// GREENFIELD SCENARIO: build the URL shortener service from scratch.
//
// This file is the live plan the orchestrator executes. Each node's `run()`
// performs a real action (writes a doc, runs the real test suite, hits a real
// in-process server) rather than simulating one — the audit log this produces
// is evidence of actual work, not a scripted transcript.

import { mkdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fail, pass, policy } from "../packages/orchestrator/src/gates.js";
import type { PlanNode, RequirementSpec } from "../packages/orchestrator/src/types.js";
import { createApp } from "../packages/service/src/app.js";
import { InMemoryUrlStore } from "../packages/service/src/infra/store.js";
import { DOCS_DIR, SERVICE_DIR } from "./lib/paths.js";
import { scanForHardcodedSecrets } from "./lib/securityScan.js";
import { run as sh } from "./lib/shell.js";

export const id = "greenfield-url-shortener";

export const requirement: RequirementSpec = {
  title: "Build a URL shortener service from scratch",
  rawRequest:
    "Build a URL shortener service from scratch with core APIs, analytics, and reliability features.",
};

const requirementsNode: PlanNode = {
  id: "requirements",
  name: "Interpret intent & normalize requirements",
  phase: "requirements",
  dependsOn: [],
  run: async () => {
    const normalized: RequirementSpec = {
      ...requirement,
      normalized:
        "Provide an HTTP API that (1) creates a short code for a long URL, optionally with a caller-supplied " +
        "alias and expiry, (2) redirects a short code to its long URL, (3) reports usage analytics per code, " +
        "and (4) does all of this with input validation, rate limiting, and safe error handling suitable for " +
        "a public-facing prototype.",
      ambiguities: [
        "\"core APIs\" does not enumerate an exact endpoint list.",
        "\"analytics\" does not specify depth (aggregate counts vs. time-series vs. referrer/geo breakdowns).",
        "\"reliability features\" does not specify which of rate limiting, retries, persistence, or HA are in scope.",
        "No persistence backend is named (in-memory vs. a real database).",
      ],
      assumptions: [
        "Core APIs = create-short-URL, redirect, per-code analytics, health check.",
        "Analytics = total hit count + last-accessed timestamp; time-series/geo breakdowns are out of scope for v1.",
        "Reliability = input validation, collision-safe code generation, per-IP rate limiting, link expiry, structured error responses.",
        "Storage is in-memory behind an interface for this prototype; swapping in Postgres/Redis is a follow-up (see docs/testing-and-tradeoffs.md).",
        "Custom aliases are added as a reasonable extension of \"core APIs\" even though not explicitly requested.",
      ],
      outOfScope: ["Authentication/authorization", "Multi-region deployment", "Admin/moderation UI", "Click geo/referrer analytics"],
    };

    mkdirSync(join(DOCS_DIR, "requirements"), { recursive: true });
    writeFileSync(
      join(DOCS_DIR, "requirements", "greenfield-spec.md"),
      `# Greenfield Requirement Spec: URL Shortener\n\n` +
        `## Raw request\n> ${normalized.rawRequest}\n\n` +
        `## Normalized problem statement\n${normalized.normalized}\n\n` +
        `## Ambiguities identified\n${normalized.ambiguities!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Assumptions made to proceed\n${normalized.assumptions!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Explicitly out of scope\n${normalized.outOfScope!.map((a) => `- ${a}`).join("\n")}\n`,
      "utf-8"
    );

    return {
      output: normalized,
      decisions: [
        {
          decision: "Proceed with 4 assumed core endpoints and in-memory storage for v1",
          rationale: "The raw request is directional, not a spec; documented assumptions let implementation start without blocking on a round-trip, while keeping the gap visible for review.",
        },
      ],
    };
  },
};

const designNode: PlanNode = {
  id: "design",
  name: "Architecture & design decisions",
  phase: "design",
  dependsOn: ["requirements"],
  run: async () => {
    mkdirSync(join(DOCS_DIR, "adr"), { recursive: true });
    const adr =
      `# ADR-001: Greenfield URL Shortener Architecture\n\n` +
      `## Status\nAccepted\n\n` +
      `## Decisions\n` +
      `1. **Storage is behind a \`UrlStore\` interface**, with an in-memory implementation for the prototype. ` +
      `Rationale: keeps the swap to Postgres/Redis a single-class change with no route/domain churn.\n` +
      `2. **Short codes are cryptographically random (7-char base62)**, not sequential/incrementing. ` +
      `Rationale: a sequential ID scheme lets anyone enumerate every URL ever shortened by walking the counter.\n` +
      `3. **Only http/https schemes are accepted** for the long URL. ` +
      `Rationale: without this, the redirect endpoint is a stored open-redirect/XSS vector via javascript:/data: URIs.\n` +
      `4. **Rate limiting is a fixed-window per-IP in-process limiter.** ` +
      `Rationale: adequate for a single-instance prototype; documented as needing a shared store once horizontally scaled.\n` +
      `5. **Async route handlers are wrapped to forward rejections to error middleware.** ` +
      `Rationale: Express 4 does not do this automatically; an unwrapped throw inside an async handler hangs the request.\n`;
    writeFileSync(join(DOCS_DIR, "adr", "ADR-001-greenfield-architecture.md"), adr, "utf-8");

    return {
      output: { adrPath: "docs/adr/ADR-001-greenfield-architecture.md" },
      decisions: [
        { decision: "Random 7-char base62 codes over sequential IDs", rationale: "Prevents enumeration of the entire URL table" },
        { decision: "Storage behind an interface, in-memory for v1", rationale: "Defers the persistence decision without blocking delivery" },
      ],
    };
  },
};

const implApiNode: PlanNode = {
  id: "impl-api",
  name: "Implement & smoke-test API layer",
  phase: "implementation",
  parallelGroup: "implementation",
  dependsOn: ["design"],
  run: async () => {
    const store = new InMemoryUrlStore();
    const app = createApp(store, { baseUrl: "http://localhost:0" });
    const server = app.listen(0);
    try {
      const port = (server.address() as AddressInfo).port;
      const health = await fetch(`http://localhost:${port}/health`);
      if (health.status !== 200) throw new Error(`GET /health returned ${health.status}`);
      const created = await fetch(`http://localhost:${port}/api/shorten`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/impl-api-check" }),
      });
      if (created.status !== 201) throw new Error(`POST /api/shorten returned ${created.status}`);
      return { output: { checked: ["GET /health", "POST /api/shorten"] } };
    } finally {
      server.close();
    }
  },
};

const implStorageNode: PlanNode = {
  id: "impl-storage",
  name: "Implement & smoke-test storage layer",
  phase: "implementation",
  parallelGroup: "implementation",
  dependsOn: ["design"],
  run: async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com/storage-check" });
    if (record.code.length !== 7) throw new Error("generated code was not 7 characters");
    const fetched = await store.getByCode(record.code);
    if (!fetched) throw new Error("round-trip getByCode failed immediately after create");
    await store.recordHit(record.code);
    const afterHit = await store.getByCode(record.code);
    if (afterHit?.hits !== 1) throw new Error("recordHit did not increment hit count");
    return { output: { checked: ["create", "getByCode", "recordHit"] } };
  },
};

const implAnalyticsNode: PlanNode = {
  id: "impl-analytics",
  name: "Implement & smoke-test analytics endpoint",
  phase: "implementation",
  parallelGroup: "implementation",
  dependsOn: ["design"],
  run: async () => {
    const store = new InMemoryUrlStore();
    const app = createApp(store, { baseUrl: "http://localhost:0" });
    const server = app.listen(0);
    try {
      const port = (server.address() as AddressInfo).port;
      const record = await store.create({ longUrl: "https://example.com/analytics-check" });
      await fetch(`http://localhost:${port}/${record.code}`, { redirect: "manual" });
      const analytics = await fetch(`http://localhost:${port}/api/analytics/${record.code}`);
      if (analytics.status !== 200) throw new Error(`GET /api/analytics/:code returned ${analytics.status}`);
      const body = (await analytics.json()) as { totalHits: number };
      if (body.totalHits !== 1) throw new Error(`expected totalHits=1 after one redirect, got ${body.totalHits}`);
      return { output: { checked: ["GET /api/analytics/:code reflects redirect hits"] } };
    } finally {
      server.close();
    }
  },
};

const testingNode: PlanNode = {
  id: "testing",
  name: "Run full automated test suite",
  phase: "testing",
  dependsOn: ["impl-api", "impl-storage", "impl-analytics"],
  exitGate: (_ctx, output) => {
    const o = output as { exitCode: number };
    return o.exitCode === 0 ? pass() : fail(`test suite exited with code ${o.exitCode}`);
  },
  run: async () => {
    const result = await sh("npx", ["vitest", "run"], SERVICE_DIR);
    const summaryLine = result.stdout.split("\n").find((l) => l.includes("Tests")) ?? "(summary not found)";
    return { output: { exitCode: result.code, summary: summaryLine.trim() } };
  },
};

const documentationNode: PlanNode = {
  id: "documentation",
  name: "Generate API reference documentation",
  phase: "documentation",
  dependsOn: ["testing"],
  run: async () => {
    const doc =
      `# URL Shortener API Reference (Greenfield v1)\n\n` +
      `Generated by the documentation stage of the greenfield orchestration run.\n\n` +
      `## GET /health\nReturns \`{ "status": "ok" }\`.\n\n` +
      `## POST /api/shorten\nBody: \`{ "url": string, "customAlias"?: string, "ttlSeconds"?: number }\`\n` +
      `Response \`201\`: \`{ code, shortUrl, longUrl, createdAt, expiresAt }\`\n` +
      `Errors: \`400\` validation, \`409\` alias taken, \`503\` code space exhausted.\n\n` +
      `## GET /:code\nRedirects \`302\` to the long URL, or \`404\`/\`410\` if missing/expired.\n\n` +
      `## GET /api/analytics/:code\nResponse \`200\`: \`{ code, longUrl, createdAt, expiresAt, totalHits, lastAccessedAt }\`, or \`404\`.\n`;
    writeFileSync(join(DOCS_DIR, "api-reference-greenfield.md"), doc, "utf-8");
    return { output: { path: "docs/api-reference-greenfield.md" } };
  },
};

const releaseNode: PlanNode = {
  id: "release",
  name: "Release readiness & sign-off",
  phase: "release",
  dependsOn: ["documentation"],
  requiresApproval: true,
  approvalSummary: (ctx) => {
    const testing = ctx.artifacts.testing as { summary: string } | undefined;
    return `Release greenfield URL shortener v1.0.0. Test suite: ${testing?.summary ?? "unknown"}. Security & compliance gates passed.`;
  },
  policyChecks: [
    policy("security", "no-hardcoded-secrets", () => {
      const scan = scanForHardcodedSecrets(join(SERVICE_DIR, "src"));
      return scan.clean ? pass() : fail(scan.findings.join("; "));
    }),
    policy("compliance", "api-docs-present", (ctx) => {
      return ctx.artifacts.documentation ? pass() : fail("documentation stage has not produced an artifact");
    }),
    policy("change-control", "tests-passed-before-release", (ctx) => {
      const testing = ctx.artifacts.testing as { exitCode: number } | undefined;
      return testing?.exitCode === 0 ? pass() : fail("testing stage did not report a clean exit code");
    }),
  ],
  run: async () => {
    mkdirSync(join(SERVICE_DIR), { recursive: true });
    const note = `## v1.0.0 - ${new Date().toISOString()}\nGreenfield release: core shorten/redirect/analytics APIs, rate limiting, validation, expiry.\n\n`;
    writeFileSync(join(SERVICE_DIR, "RELEASE_NOTES.md"), note, { flag: "a" });
    return { output: { released: true, version: "1.0.0" } };
  },
};

export const nodes: PlanNode[] = [
  requirementsNode,
  designNode,
  implApiNode,
  implStorageNode,
  implAnalyticsNode,
  testingNode,
  documentationNode,
  releaseNode,
];
