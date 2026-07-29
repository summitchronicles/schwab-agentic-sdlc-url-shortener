// AMBIGUOUS SCENARIO: "Make the analytics better."
//
// This is deliberately a single underspecified sentence — the kind of ask
// that actually shows up in a backlog. The requirements node does NOT guess
// silently: it surfaces two concrete interpretations, asks a human to pick
// one via the *first* approval checkpoint in the pipeline (not just the usual
// release gate), and the chosen scope then determines — for real, via
// activationCondition — whether the optional CSV-export branch of the DAG
// ever runs at all. This is the scenario that exercises dynamic re-planning
// end-to-end: same scenario file, two different shapes of executed plan
// depending on what the reviewer decides.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, pass, policy } from "../packages/orchestrator/src/gates.js";
import type { PlanNode, RequirementSpec, RunContext } from "../packages/orchestrator/src/types.js";
import { DOCS_DIR, SERVICE_DIR } from "./lib/paths.js";
import { scanForHardcodedSecrets } from "./lib/securityScan.js";
import { run as sh } from "./lib/shell.js";

export const id = "ambiguous-better-analytics";

export const requirement: RequirementSpec = {
  title: "Make the analytics better",
  rawRequest: "Make the analytics better.",
};

const TYPES_PATH = join(SERVICE_DIR, "src", "domain", "types.ts");
const STORE_PATH = join(SERVICE_DIR, "src", "infra", "store.ts");
const REDIRECT_PATH = join(SERVICE_DIR, "src", "routes", "redirect.ts");
const ANALYTICS_PATH = join(SERVICE_DIR, "src", "routes", "analytics.ts");
const ANALYTICS_EXPORT_PATH = join(SERVICE_DIR, "src", "routes", "analyticsExport.ts");
const APP_PATH = join(SERVICE_DIR, "src", "app.ts");
const UNIQUE_VISITORS_TEST_PATH = join(SERVICE_DIR, "tests", "uniqueVisitors.test.ts");
const ANALYTICS_EXPORT_TEST_PATH = join(SERVICE_DIR, "tests", "analyticsExport.test.ts");

type ChosenScope = "minimal" | "expanded";

function getChosenScope(ctx: RunContext): ChosenScope | undefined {
  return (ctx.artifacts.requirements as { chosenScope?: ChosenScope } | undefined)?.chosenScope;
}

const requirementsNode: PlanNode = {
  id: "requirements",
  name: "Interpret intent, surface ambiguity, get scope decision",
  phase: "requirements",
  dependsOn: [],
  requiresApproval: true,
  approvalSummary: () =>
    'The request "Make the analytics better" has two credible readings. Approve with --comment "scope=minimal" ' +
    "for option A only, or --comment \"scope=expanded\" to also authorize option B. " +
    "A) Minimal (recommended default): add unique-visitor counts (dedupe by hashed client IP) to the existing " +
    "per-code analytics response. Small, low-risk, extends the current data model. " +
    "B) Expanded (A, plus): also add a CSV export endpoint for a code's analytics. Bigger surface area — a new " +
    "route, content-type handling, and export-specific tests.",
  run: async (ctx) => {
    const approval = ctx.approvals.requirements;
    const match = approval?.comment?.match(/scope=(minimal|expanded)/i);
    const usedDefault = !match;
    const chosenScope: ChosenScope = (match?.[1]?.toLowerCase() as ChosenScope | undefined) ?? "minimal";

    const normalized: RequirementSpec = {
      ...requirement,
      normalized:
        "Add unique-visitor tracking to per-code analytics via hashed-IP dedup." +
        (chosenScope === "expanded" ? " Additionally, add a CSV export endpoint for a single code's analytics." : ""),
      ambiguities: [
        '"better" does not say which dimension: more metrics, a UI, exports, or real-time updates were all plausible readings.',
        "No decision authority was given up front on how large a change to make from one vague sentence.",
      ],
      assumptions: [
        "Unique-visitor counting (option A) is in scope regardless of the decision below — it's the smallest change that clearly satisfies \"better\" without over-committing.",
        "CSV export (option B) is scoped as an explicit opt-in, not a default, because it's a larger surface area than the raw request justifies on its own.",
        "\"Unique visitor\" = distinct hashed client IP per code; this is an approximation, not a durable identity system, and is documented as such.",
      ],
      outOfScope: ["A UI/dashboard", "Real-time/streaming analytics", "Referrer or geographic breakdowns"],
    };

    mkdirSync(join(DOCS_DIR, "ambiguous"), { recursive: true });
    writeFileSync(
      join(DOCS_DIR, "ambiguous", "requirement-spec.md"),
      `# Ambiguous Requirement Spec: "Make the analytics better"\n\n` +
        `## Raw request\n> ${normalized.rawRequest}\n\n` +
        `## Normalized problem statement\n${normalized.normalized}\n\n` +
        `## Ambiguities identified\n${normalized.ambiguities!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Assumptions made to proceed\n${normalized.assumptions!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Explicitly out of scope\n${normalized.outOfScope!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Scope decision\n**${chosenScope}**${usedDefault ? " (default applied — approval carried no explicit scope comment)" : " (explicit reviewer decision)"}\n`,
      "utf-8"
    );

    return {
      output: { ...normalized, chosenScope },
      decisions: [
        {
          decision: `Scope resolved to "${chosenScope}"`,
          rationale: usedDefault
            ? "No explicit scope was given in the approval comment; defaulted to the smaller, safer option rather than guessing at the larger one."
            : "Reviewer explicitly authorized the larger surface area via the approval comment.",
        },
      ],
    };
  },
};

const designNode: PlanNode = {
  id: "design",
  name: "Design the analytics extension",
  phase: "design",
  dependsOn: ["requirements"],
  run: async (ctx) => {
    const scope = getChosenScope(ctx) ?? "minimal";
    const adr =
      `# ADR-002: Unique-Visitor Tracking${scope === "expanded" ? " + CSV Export" : ""}\n\n` +
      `## Status\nAccepted (scope: ${scope})\n\n` +
      `## Decisions\n` +
      `1. **Visitor identity is a hash of the client IP, not the raw IP.** Rationale: avoids storing raw client ` +
      `IPs in memory; explicitly documented as dedup-only, not a privacy/anonymization guarantee.\n` +
      `2. **Per-code visitor-hash tracking is capped (10,000 distinct hashes).** Rationale: an extremely popular ` +
      `link should not be able to grow one code's memory footprint without bound; hits still count past the cap, ` +
      `only the unique-visitor dedup set stops growing.\n` +
      (scope === "expanded"
        ? `3. **CSV export is a separate route, not a query param on the JSON endpoint.** Rationale: different ` +
          `content type and caching/download semantics deserve their own route rather than branching one handler on Accept headers.\n`
        : `3. CSV export was **not** built this run — scope was resolved to "minimal" at the requirements approval gate.\n`);
    writeFileSync(join(DOCS_DIR, "ambiguous", "design.md"), adr, "utf-8");
    return { output: { scope } };
  },
};

const implUniqueVisitorsNode: PlanNode = {
  id: "impl-unique-visitors",
  name: "Implement unique-visitor tracking",
  phase: "implementation",
  parallelGroup: "ambiguous-implementation",
  dependsOn: ["design"],
  exitGate: () => {
    const storeSource = readFileSync(STORE_PATH, "utf-8");
    return /uniqueVisitors/.test(storeSource) ? pass() : fail("store.ts was not patched with uniqueVisitors tracking");
  },
  run: async () => {
    let types = readFileSync(TYPES_PATH, "utf-8");
    if (!types.includes("uniqueVisitors")) {
      types = types.replace("hits: number;", "hits: number;\n  uniqueVisitors: number;");
      writeFileSync(TYPES_PATH, types, "utf-8");
    }

    const storeSource = `import { createHash } from "node:crypto";
import { generateCode } from "../domain/codec.js";
import { AliasTakenError, CodeSpaceExhaustedError, type CreateShortUrlInput, type ShortUrl } from "../domain/types.js";

const CODE_GENERATION_ATTEMPTS = 5;
// Caps memory spent deduping visitors on one very popular link: once a code
// has this many distinct hashes tracked, further hits still count toward
// \`hits\`, they just stop growing the dedupe set. uniqueVisitors then reads as
// "at least N" past the cap — called out in the API docs, not left implicit.
const MAX_TRACKED_VISITORS_PER_CODE = 10_000;

/**
 * Storage is behind an interface on purpose: the in-memory map below is fine
 * for a prototype and for tests, but it doesn't survive a restart and doesn't
 * scale past one process. Swapping in a Postgres/Redis-backed implementation
 * later means writing one new class, not touching routes or domain logic.
 */
export interface UrlStore {
  create(input: CreateShortUrlInput): Promise<ShortUrl>;
  getByCode(code: string): Promise<ShortUrl | null>;
  recordHit(code: string, visitorId?: string): Promise<ShortUrl | null>;
  size(): Promise<number>;
}

/** Not an anonymization guarantee: an unsalted hash of an IPv4 address is
 * reversible by dictionary lookup over the (small) address space. It only
 * needs to be a stable per-visitor dedup key, which this provides — it is
 * not a substitute for a real privacy review if a no-PII requirement ever
 * applies here (see docs/ambiguous/design.md). */
function hashVisitorId(visitorId: string): string {
  return createHash("sha256").update(visitorId).digest("hex").slice(0, 16);
}

export class InMemoryUrlStore implements UrlStore {
  private readonly byCode = new Map<string, ShortUrl>();
  private readonly visitorHashesByCode = new Map<string, Set<string>>();

  async create(input: CreateShortUrlInput): Promise<ShortUrl> {
    const code = input.customAlias ? await this.reserveAlias(input.customAlias) : await this.reserveGeneratedCode();
    const now = new Date();
    const record: ShortUrl = {
      code,
      longUrl: input.longUrl,
      createdAt: now.toISOString(),
      expiresAt: input.ttlSeconds ? new Date(now.getTime() + input.ttlSeconds * 1000).toISOString() : null,
      hits: 0,
      uniqueVisitors: 0,
      lastAccessedAt: null,
    };
    this.byCode.set(code, record);
    return record;
  }

  async getByCode(code: string): Promise<ShortUrl | null> {
    return this.byCode.get(code) ?? null;
  }

  async recordHit(code: string, visitorId?: string): Promise<ShortUrl | null> {
    const record = this.byCode.get(code);
    if (!record) return null;
    record.hits += 1;
    record.lastAccessedAt = new Date().toISOString();

    if (visitorId) {
      let hashes = this.visitorHashesByCode.get(code);
      if (!hashes) {
        hashes = new Set();
        this.visitorHashesByCode.set(code, hashes);
      }
      if (hashes.size < MAX_TRACKED_VISITORS_PER_CODE) {
        hashes.add(hashVisitorId(visitorId));
      }
      record.uniqueVisitors = hashes.size;
    }

    return record;
  }

  async size(): Promise<number> {
    return this.byCode.size;
  }

  private async reserveAlias(alias: string): Promise<string> {
    if (this.byCode.has(alias)) throw new AliasTakenError(alias);
    return alias;
  }

  private async reserveGeneratedCode(): Promise<string> {
    for (let attempt = 0; attempt < CODE_GENERATION_ATTEMPTS; attempt++) {
      const candidate = generateCode();
      if (!this.byCode.has(candidate)) return candidate;
    }
    throw new CodeSpaceExhaustedError();
  }
}
`;
    writeFileSync(STORE_PATH, storeSource, "utf-8");

    let redirect = readFileSync(REDIRECT_PATH, "utf-8");
    redirect = redirect.replace("await store.recordHit(code);", "await store.recordHit(code, req.ip);");
    writeFileSync(REDIRECT_PATH, redirect, "utf-8");

    let analytics = readFileSync(ANALYTICS_PATH, "utf-8");
    if (!analytics.includes("uniqueVisitors")) {
      analytics = analytics.replace("totalHits: record.hits,", "totalHits: record.hits,\n      uniqueVisitors: record.uniqueVisitors,");
      writeFileSync(ANALYTICS_PATH, analytics, "utf-8");
    }

    const test = `import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

function buildApp() {
  return createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
}

describe("unique visitor tracking (HTTP)", () => {
  it("counts repeat visits from the same client as one unique visitor", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/a" });
    const code = create.body.code;

    await request(app).get(\`/\${code}\`);
    await request(app).get(\`/\${code}\`);

    const analytics = await request(app).get(\`/api/analytics/\${code}\`);
    expect(analytics.body.totalHits).toBe(2);
    expect(analytics.body.uniqueVisitors).toBe(1);
  });

  it("reports zero unique visitors before any redirect", async () => {
    const app = buildApp();
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/b" });
    const analytics = await request(app).get(\`/api/analytics/\${create.body.code}\`);
    expect(analytics.body.uniqueVisitors).toBe(0);
  });
});

describe("unique visitor tracking (store)", () => {
  it("counts distinct visitor ids as distinct unique visitors, repeats as one", async () => {
    const store = new InMemoryUrlStore();
    const record = await store.create({ longUrl: "https://example.com/c" });
    await store.recordHit(record.code, "1.2.3.4");
    await store.recordHit(record.code, "5.6.7.8");
    await store.recordHit(record.code, "1.2.3.4");
    const after = await store.getByCode(record.code);
    expect(after?.hits).toBe(3);
    expect(after?.uniqueVisitors).toBe(2);
  });
});
`;
    writeFileSync(UNIQUE_VISITORS_TEST_PATH, test, "utf-8");

    return { output: { implemented: "unique-visitor-tracking" } };
  },
};

const implCsvExportNode: PlanNode = {
  id: "impl-csv-export",
  name: "Implement CSV export endpoint (expanded scope only)",
  phase: "implementation",
  parallelGroup: "ambiguous-implementation",
  dependsOn: ["design"],
  activationCondition: (ctx) => getChosenScope(ctx) === "expanded",
  exitGate: () => {
    const appSource = readFileSync(APP_PATH, "utf-8");
    return /analyticsExportRouter/.test(appSource) ? pass() : fail("app.ts was not patched to mount the CSV export router");
  },
  run: async () => {
    const routeSource = `import { Router } from "express";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

function csvEscape(value: string): string {
  return /[",\\n]/.test(value) ? \`"\${value.replace(/"/g, '""')}"\` : value;
}

export function analyticsExportRouter(store: UrlStore): Router {
  const router = Router();

  router.get(
    "/api/analytics/:code/export.csv",
    asyncHandler(async (req, res) => {
      const { code } = req.params;
      if (!code) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Unknown route" } });

      const record = await store.getByCode(code);
      if (!record) {
        return res.status(404).json({ error: { code: "NOT_FOUND", message: \`No URL found for code "\${code}"\` } });
      }

      const header = "code,longUrl,createdAt,expiresAt,totalHits,uniqueVisitors,lastAccessedAt";
      const row = [
        record.code,
        record.longUrl,
        record.createdAt,
        record.expiresAt ?? "",
        String(record.hits),
        String(record.uniqueVisitors),
        record.lastAccessedAt ?? "",
      ]
        .map(csvEscape)
        .join(",");

      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", \`attachment; filename="\${code}-analytics.csv"\`);
      return res.status(200).send(\`\${header}\\n\${row}\\n\`);
    })
  );

  return router;
}
`;
    writeFileSync(ANALYTICS_EXPORT_PATH, routeSource, "utf-8");

    let appSource = readFileSync(APP_PATH, "utf-8");
    if (!appSource.includes("analyticsExportRouter")) {
      appSource = appSource.replace(
        'import { analyticsRouter } from "./routes/analytics.js";',
        'import { analyticsRouter } from "./routes/analytics.js";\nimport { analyticsExportRouter } from "./routes/analyticsExport.js";'
      );
      appSource = appSource.replace(
        "app.use(analyticsRouter(store));",
        "app.use(analyticsExportRouter(store));\n  app.use(analyticsRouter(store));"
      );
      writeFileSync(APP_PATH, appSource, "utf-8");
    }

    const test = `import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

describe("GET /api/analytics/:code/export.csv", () => {
  it("returns a CSV row for the code's analytics", async () => {
    const app = createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
    const create = await request(app).post("/api/shorten").send({ url: "https://example.com/csv" });
    const res = await request(app).get(\`/api/analytics/\${create.body.code}/export.csv\`);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.text.split("\\n")[0]).toBe("code,longUrl,createdAt,expiresAt,totalHits,uniqueVisitors,lastAccessedAt");
    expect(res.text).toContain(create.body.code);
  });

  it("returns 404 for an unknown code", async () => {
    const app = createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
    const res = await request(app).get("/api/analytics/nope/export.csv");
    expect(res.status).toBe(404);
  });
});
`;
    writeFileSync(ANALYTICS_EXPORT_TEST_PATH, test, "utf-8");

    return { output: { implemented: "csv-export" } };
  },
};

const testingNode: PlanNode = {
  id: "testing",
  name: "Run full regression suite",
  phase: "testing",
  // Both listed unconditionally: impl-csv-export resolves to "not_applicable"
  // when scope=minimal, which satisfies this dependency without ever running —
  // see the engine's `depSatisfied` helper. This is the OR-join-safe pattern.
  dependsOn: ["impl-unique-visitors", "impl-csv-export"],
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
  name: "Document what was actually built",
  phase: "documentation",
  dependsOn: ["testing"],
  run: async (ctx) => {
    const csvBuilt = Boolean(ctx.artifacts["impl-csv-export"]);
    const doc =
      `# Ambiguous Change: Analytics Improvements\n\n` +
      `Resolved from the raw request "Make the analytics better." — see docs/ambiguous/requirement-spec.md for ` +
      `the ambiguity analysis and docs/ambiguous/design.md for the design decisions.\n\n` +
      `## Built this run\n` +
      `- Unique-visitor counts, added to \`GET /api/analytics/:code\` as \`uniqueVisitors\`.\n` +
      (csvBuilt
        ? `- \`GET /api/analytics/:code/export.csv\` — CSV export of a code's analytics (expanded scope was approved).\n`
        : `- CSV export was **not** built this run (scope was resolved to "minimal" at the requirements approval gate; the plan node for it exists but never activated).\n`);
    writeFileSync(join(DOCS_DIR, "ambiguous", "changes.md"), doc, "utf-8");
    return { output: { path: "docs/ambiguous/changes.md", csvBuilt } };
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
    const scope = getChosenScope(ctx) ?? "minimal";
    return `Release v1.2.0 (scope: ${scope}): unique-visitor analytics${scope === "expanded" ? " + CSV export" : ""}. Test suite: ${testing?.summary ?? "unknown"}.`;
  },
  policyChecks: [
    policy("security", "no-hardcoded-secrets", () => {
      const scan = scanForHardcodedSecrets(join(SERVICE_DIR, "src"));
      return scan.clean ? pass() : fail(scan.findings.join("; "));
    }),
    policy("compliance", "docs-present", (ctx) => (ctx.artifacts.documentation ? pass() : fail("documentation stage produced no artifact"))),
    policy("change-control", "tests-passed-before-release", (ctx) => {
      const testing = ctx.artifacts.testing as { exitCode: number } | undefined;
      return testing?.exitCode === 0 ? pass() : fail("testing stage did not report a clean exit code");
    }),
  ],
  run: async (ctx) => {
    const scope = getChosenScope(ctx) ?? "minimal";
    if (!existsSync(join(SERVICE_DIR, "RELEASE_NOTES.md"))) writeFileSync(join(SERVICE_DIR, "RELEASE_NOTES.md"), "", "utf-8");
    const note = `## v1.2.0 - ${new Date().toISOString()}\nAnalytics improvements (scope: ${scope}): unique-visitor counts${
      scope === "expanded" ? " + CSV export endpoint" : ""
    }.\n\n`;
    writeFileSync(join(SERVICE_DIR, "RELEASE_NOTES.md"), note, { flag: "a" });
    return { output: { released: true, version: "1.2.0", scope } };
  },
};

export const nodes: PlanNode[] = [
  requirementsNode,
  designNode,
  implUniqueVisitorsNode,
  implCsvExportNode,
  testingNode,
  documentationNode,
  releaseNode,
];
