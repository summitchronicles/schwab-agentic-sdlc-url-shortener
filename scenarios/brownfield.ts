// BROWNFIELD SCENARIO: two real changes to the already-shipped greenfield service.
//   1. Bug fix: infra/rateLimiter.ts's per-IP window map is never pruned, so a
//      long-running process accumulates one entry per distinct client IP forever
//      — a genuine memory leak that was shipped in the greenfield build.
//   2. Feature: a bulk "shorten many URLs in one call" endpoint, requested for
//      a marketing CSV-import workflow.
// Every file this scenario touches is patched for real by the run() functions
// below (not staged ahead of time), and the exit gates re-read those files
// from disk to verify the patch actually landed before letting testing proceed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, pass, policy } from "../packages/orchestrator/src/gates.js";
import type { PlanNode, RequirementSpec } from "../packages/orchestrator/src/types.js";
import { DOCS_DIR, SERVICE_DIR } from "./lib/paths.js";
import { scanForHardcodedSecrets } from "./lib/securityScan.js";
import { run as sh } from "./lib/shell.js";

export const id = "brownfield-batch-and-leak-fix";

export const requirement: RequirementSpec = {
  title: "Fix rate-limiter memory growth; add bulk URL shortening",
  rawRequest:
    "On-call reports the service's memory grows slowly over time in production. Separately, marketing wants " +
    "to bulk-import a CSV of URLs and shorten them all in one API call.",
};

const RATE_LIMITER_PATH = join(SERVICE_DIR, "src", "infra", "rateLimiter.ts");
const RATE_LIMITER_TEST_PATH = join(SERVICE_DIR, "tests", "rateLimiter.test.ts");
const BATCH_ROUTE_PATH = join(SERVICE_DIR, "src", "routes", "batchShorten.ts");
const BATCH_ROUTE_TEST_PATH = join(SERVICE_DIR, "tests", "batchShorten.test.ts");
const APP_PATH = join(SERVICE_DIR, "src", "app.ts");

const requirementsNode: PlanNode = {
  id: "requirements",
  name: "Interpret intent & normalize requirements",
  phase: "requirements",
  dependsOn: [],
  run: async () => {
    const normalized: RequirementSpec = {
      ...requirement,
      normalized:
        "(a) Bound the rate limiter's memory footprint by evicting expired per-IP windows instead of retaining " +
        "them forever. (b) Add POST /api/shorten/batch accepting an array of URLs and returning a per-item " +
        "success/error result, without becoming a new DoS surface itself.",
      ambiguities: [
        "\"grows slowly over time\" is not a number — no memory ceiling or growth rate was given.",
        "No maximum batch size was specified for the bulk endpoint.",
        "Partial-failure behavior for the batch endpoint (all-or-nothing vs. per-item) was not specified.",
      ],
      assumptions: [
        "The leak is the rate limiter's `windows` Map, which is the only unbounded per-client structure in the service — confirmed in impact analysis below, not assumed blindly.",
        "Batch size is capped at 50 URLs per call: enough for a real bulk-import use case, small enough to bound worst-case request cost.",
        "Batch semantics are per-item (partial success): one malformed URL in a batch of 50 shouldn't fail the other 49. Response uses HTTP 207 Multi-Status.",
      ],
      outOfScope: ["Async/queued batch processing for very large imports", "A dedicated CSV upload endpoint (client parses CSV, sends JSON array)"],
    };

    mkdirSync(join(DOCS_DIR, "requirements"), { recursive: true });
    writeFileSync(
      join(DOCS_DIR, "requirements", "brownfield-spec.md"),
      `# Brownfield Requirement Spec: Rate-Limiter Fix + Bulk Shorten\n\n` +
        `## Raw request\n> ${normalized.rawRequest}\n\n` +
        `## Normalized problem statement\n${normalized.normalized}\n\n` +
        `## Ambiguities identified\n${normalized.ambiguities!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Assumptions made to proceed\n${normalized.assumptions!.map((a) => `- ${a}`).join("\n")}\n\n` +
        `## Explicitly out of scope\n${normalized.outOfScope!.map((a) => `- ${a}`).join("\n")}\n`,
      "utf-8"
    );

    return { output: normalized };
  },
};

const impactAnalysisNode: PlanNode = {
  id: "impact-analysis",
  name: "Codebase impact analysis",
  phase: "design",
  dependsOn: ["requirements"],
  run: async () => {
    const rateLimiterSource = readFileSync(RATE_LIMITER_PATH, "utf-8");
    const hasCleanup = /sweep/i.test(rateLimiterSource);
    const appSource = readFileSync(APP_PATH, "utf-8");

    mkdirSync(join(DOCS_DIR, "brownfield"), { recursive: true });
    const report =
      `# Brownfield Impact Analysis\n\n` +
      `## Modules read to produce this report\n` +
      `- \`packages/service/src/infra/rateLimiter.ts\` (${rateLimiterSource.split("\n").length} lines)\n` +
      `- \`packages/service/src/app.ts\` (${appSource.split("\n").length} lines, route registration point)\n\n` +
      `## Finding: confirmed memory leak\n` +
      `Static read of \`rateLimiter.ts\` shows the per-IP \`windows\` Map has entries added on every new client ` +
      `IP and **${hasCleanup ? "already has" : "has no"}** eviction path. ${
        hasCleanup ? "" : "Every distinct IP the process ever sees stays in memory for the process lifetime — this matches the on-call report."
      }\n\n` +
      `## Data flow\n` +
      `Client -> Express (\`app.ts\`) -> \`rateLimiter\` middleware (reads/writes \`windows\` Map) -> route handlers ` +
      `(\`shorten\`/\`redirect\`/\`analytics\`, and the new \`batchShorten\`) -> \`UrlStore\`.\n\n` +
      `## Impacted modules for this change\n` +
      `- \`infra/rateLimiter.ts\` — add bounded eviction (bug fix)\n` +
      `- \`routes/batchShorten.ts\` — new file (feature)\n` +
      `- \`app.ts\` — mount the new router (integration point)\n` +
      `- \`domain/validation.ts\` — reused as-is for per-item URL validation, no changes needed\n\n` +
      `## Risk called out for the release gate\n` +
      `A bulk endpoint without its own size cap would let one request force the server to generate N codes in a ` +
      `single event-loop turn — a self-inflicted DoS. The implementation stage must enforce a hard cap, and the ` +
      `release gate re-checks for it (see policy checks on the \`release\` node).\n`;
    writeFileSync(join(DOCS_DIR, "brownfield", "impact-analysis.md"), report, "utf-8");

    return {
      output: { hasCleanup, reportPath: "docs/brownfield/impact-analysis.md" },
      decisions: [
        {
          decision: hasCleanup ? "Rate limiter already has cleanup; skip redundant fix" : "Confirmed rate limiter leak; scheduling a real fix",
          rationale: "Read the actual source rather than trusting the bug report's description at face value",
        },
      ],
    };
  },
};

const fixRateLimiterNode: PlanNode = {
  id: "fix-rate-limiter-leak",
  name: "Fix rate-limiter memory leak",
  phase: "implementation",
  parallelGroup: "brownfield-implementation",
  dependsOn: ["impact-analysis"],
  exitGate: () => {
    const source = readFileSync(RATE_LIMITER_PATH, "utf-8");
    return /export function sweepExpired/.test(source) ? pass() : fail("patched file is missing the exported sweepExpired function");
  },
  run: async () => {
    const fixed = `import type { NextFunction, Request, Response } from "express";

export interface Window {
  count: number;
  resetAt: number;
}

/** Pure and unit-testable on its own: removes windows whose lockout period has
 * already elapsed. Exported (not just used internally) specifically so the fix
 * can be verified by a real test rather than by re-reading the source. */
export function sweepExpired(windows: Map<string, Window>, now: number): number {
  let removed = 0;
  for (const [key, w] of windows) {
    if (w.resetAt <= now) {
      windows.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Fixed-window per-IP limiter. Previously never pruned \`windows\`, so a
 * long-running process accumulated one entry per distinct client IP forever —
 * a real memory leak caught during brownfield review (see
 * docs/brownfield/impact-analysis.md). Now sweeps expired entries every
 * \`sweepEvery\` requests, bounding memory to roughly the number of *active*
 * clients rather than the number of clients ever seen.
 */
export function rateLimiter(opts: { windowMs: number; max: number; sweepEvery?: number }) {
  const windows = new Map<string, Window>();
  const sweepEvery = opts.sweepEvery ?? 500;
  let requestsSinceSweep = 0;

  return (req: Request, res: Response, next: NextFunction) => {
    requestsSinceSweep += 1;
    if (requestsSinceSweep >= sweepEvery) {
      requestsSinceSweep = 0;
      sweepExpired(windows, Date.now());
    }

    const key = req.ip ?? "unknown";
    const now = Date.now();
    const existing = windows.get(key);

    if (!existing || existing.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }

    if (existing.count >= opts.max) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        error: { code: "RATE_LIMITED", message: \`Too many requests. Retry after \${retryAfterSeconds}s.\` },
      });
    }

    existing.count += 1;
    return next();
  };
}
`;
    writeFileSync(RATE_LIMITER_PATH, fixed, "utf-8");

    const test = `import { describe, expect, it } from "vitest";
import { sweepExpired, type Window } from "../src/infra/rateLimiter.js";

describe("sweepExpired", () => {
  it("removes only windows whose resetAt has passed", () => {
    const windows = new Map<string, Window>([
      ["expired-client", { count: 3, resetAt: 1_000 }],
      ["active-client", { count: 1, resetAt: 5_000 }],
    ]);
    const removed = sweepExpired(windows, 2_000);
    expect(removed).toBe(1);
    expect(windows.has("expired-client")).toBe(false);
    expect(windows.has("active-client")).toBe(true);
  });

  it("is a no-op when nothing has expired", () => {
    const windows = new Map<string, Window>([["client", { count: 1, resetAt: 9_000 }]]);
    expect(sweepExpired(windows, 1_000)).toBe(0);
    expect(windows.size).toBe(1);
  });

  it("bounds memory: many distinct clients past their window are all reclaimed", () => {
    const windows = new Map<string, Window>();
    for (let i = 0; i < 10_000; i++) windows.set(\`client-\${i}\`, { count: 1, resetAt: 0 });
    const removed = sweepExpired(windows, Date.now());
    expect(removed).toBe(10_000);
    expect(windows.size).toBe(0);
  });
});
`;
    writeFileSync(RATE_LIMITER_TEST_PATH, test, "utf-8");

    return { output: { fixed: true, testPath: "packages/service/tests/rateLimiter.test.ts" } };
  },
};

const addBatchEndpointNode: PlanNode = {
  id: "add-batch-endpoint",
  name: "Add bulk shorten endpoint",
  phase: "implementation",
  parallelGroup: "brownfield-implementation",
  dependsOn: ["impact-analysis"],
  exitGate: () => {
    const source = readFileSync(BATCH_ROUTE_PATH, "utf-8");
    if (!/MAX_BATCH_SIZE\s*=\s*\d+/.test(source)) return fail("generated batch route has no MAX_BATCH_SIZE cap — DoS risk flagged in impact analysis");
    const appSource = readFileSync(APP_PATH, "utf-8");
    if (!/batchShortenRouter/.test(appSource)) return fail("app.ts was not patched to mount the batch router");
    return pass();
  },
  run: async () => {
    const routeSource = `import { Router } from "express";
import { validateLongUrl } from "../domain/validation.js";
import { AliasTakenError, CodeSpaceExhaustedError, ValidationError } from "../domain/types.js";
import { asyncHandler } from "../infra/asyncHandler.js";
import type { UrlStore } from "../infra/store.js";

// Hard cap on batch size: without one, a single request can force the server
// to allocate an unbounded number of codes in one event-loop turn — a cheap
// self-inflicted DoS. Flagged in docs/brownfield/impact-analysis.md and
// enforced here; the release gate greps for this constant before shipping.
const MAX_BATCH_SIZE = 50;

export function batchShortenRouter(store: UrlStore, baseUrl: string): Router {
  const router = Router();

  router.post(
    "/api/shorten/batch",
    asyncHandler(async (req, res) => {
      const urls: unknown = req.body?.urls;
      if (!Array.isArray(urls) || urls.length === 0) {
        return res.status(400).json({ error: { code: "VALIDATION_ERROR", field: "urls", message: "urls must be a non-empty array" } });
      }
      if (urls.length > MAX_BATCH_SIZE) {
        return res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            field: "urls",
            message: \`urls must contain at most \${MAX_BATCH_SIZE} items (got \${urls.length})\`,
          },
        });
      }

      const results = await Promise.all(
        urls.map(async (raw: unknown) => {
          try {
            const longUrl = validateLongUrl(raw);
            const record = await store.create({ longUrl });
            return { url: raw, code: record.code, shortUrl: \`\${baseUrl}/\${record.code}\` };
          } catch (err) {
            if (err instanceof ValidationError || err instanceof AliasTakenError || err instanceof CodeSpaceExhaustedError) {
              return { url: raw, error: err.message };
            }
            return { url: raw, error: "unexpected error" };
          }
        })
      );

      // 207 Multi-Status: the call as a whole succeeded, but individual items
      // may have failed independently — the client needs per-item results, not
      // a single pass/fail for the batch.
      return res.status(207).json({ results });
    })
  );

  return router;
}
`;
    writeFileSync(BATCH_ROUTE_PATH, routeSource, "utf-8");

    let appSource = readFileSync(APP_PATH, "utf-8");
    if (!appSource.includes("batchShortenRouter")) {
      appSource = appSource.replace(
        'import { shortenRouter } from "./routes/shorten.js";',
        'import { shortenRouter } from "./routes/shorten.js";\nimport { batchShortenRouter } from "./routes/batchShorten.js";'
      );
      appSource = appSource.replace(
        "app.use(shortenRouter(store, baseUrl));",
        "app.use(shortenRouter(store, baseUrl));\n  app.use(batchShortenRouter(store, baseUrl));"
      );
      writeFileSync(APP_PATH, appSource, "utf-8");
    }

    const test = `import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { InMemoryUrlStore } from "../src/infra/store.js";

function buildApp() {
  return createApp(new InMemoryUrlStore(), { baseUrl: "http://short.test", rateLimit: { windowMs: 60_000, max: 1000 } });
}

describe("POST /api/shorten/batch", () => {
  it("shortens every valid URL and reports per-item results", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/shorten/batch")
      .send({ urls: ["https://example.com/one", "https://example.com/two"] });

    expect(res.status).toBe(207);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0].code).toBeDefined();
    expect(res.body.results[1].code).toBeDefined();
  });

  it("reports a per-item error without failing the whole batch", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/shorten/batch")
      .send({ urls: ["https://example.com/ok", "javascript:alert(1)"] });

    expect(res.status).toBe(207);
    expect(res.body.results[0].code).toBeDefined();
    expect(res.body.results[1].error).toBeDefined();
    expect(res.body.results[1].code).toBeUndefined();
  });

  it("rejects an empty array", async () => {
    const app = buildApp();
    const res = await request(app).post("/api/shorten/batch").send({ urls: [] });
    expect(res.status).toBe(400);
  });

  it("rejects a batch over the size cap", async () => {
    const app = buildApp();
    const urls = Array.from({ length: 51 }, (_, i) => \`https://example.com/\${i}\`);
    const res = await request(app).post("/api/shorten/batch").send({ urls });
    expect(res.status).toBe(400);
    expect(res.body.error.field).toBe("urls");
  });
});
`;
    writeFileSync(BATCH_ROUTE_TEST_PATH, test, "utf-8");

    return { output: { added: true, cap: 50 } };
  },
};

const testingNode: PlanNode = {
  id: "testing",
  name: "Run full regression suite",
  phase: "testing",
  dependsOn: ["fix-rate-limiter-leak", "add-batch-endpoint"],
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
  name: "Update documentation",
  phase: "documentation",
  dependsOn: ["testing"],
  run: async () => {
    const doc =
      `# Brownfield Change: Bulk Shorten + Rate-Limiter Fix\n\n` +
      `## POST /api/shorten/batch\n` +
      `Body: \`{ "urls": string[] }\` (max 50 items)\n` +
      `Response \`207\`: \`{ "results": [{ url, code?, shortUrl?, error? }] }\` — per-item, not all-or-nothing.\n` +
      `Response \`400\`: empty array or over the 50-item cap.\n\n` +
      `## Fixed: rate limiter memory growth\n` +
      `\`infra/rateLimiter.ts\` now evicts expired per-IP windows every 500 requests instead of retaining them ` +
      `for the life of the process. See docs/brownfield/impact-analysis.md for the original finding.\n`;
    writeFileSync(join(DOCS_DIR, "brownfield", "changes.md"), doc, "utf-8");
    return { output: { path: "docs/brownfield/changes.md" } };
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
    return `Release v1.1.0: rate-limiter leak fix + bulk shorten endpoint (cap=50). Test suite: ${testing?.summary ?? "unknown"}.`;
  },
  policyChecks: [
    policy("security", "no-hardcoded-secrets", () => {
      const scan = scanForHardcodedSecrets(join(SERVICE_DIR, "src"));
      return scan.clean ? pass() : fail(scan.findings.join("; "));
    }),
    policy("security", "batch-endpoint-size-bounded", () => {
      const source = readFileSync(BATCH_ROUTE_PATH, "utf-8");
      return /MAX_BATCH_SIZE\s*=\s*\d+/.test(source) ? pass() : fail("batch route has no size cap");
    }),
    policy("compliance", "docs-present", (ctx) => (ctx.artifacts.documentation ? pass() : fail("documentation stage produced no artifact"))),
    policy("change-control", "tests-passed-before-release", (ctx) => {
      const testing = ctx.artifacts.testing as { exitCode: number } | undefined;
      return testing?.exitCode === 0 ? pass() : fail("testing stage did not report a clean exit code");
    }),
  ],
  run: async () => {
    if (!existsSync(join(SERVICE_DIR, "RELEASE_NOTES.md"))) writeFileSync(join(SERVICE_DIR, "RELEASE_NOTES.md"), "", "utf-8");
    const note = `## v1.1.0 - ${new Date().toISOString()}\nBrownfield: fixed rate-limiter memory leak; added POST /api/shorten/batch (cap 50, partial-success semantics).\n\n`;
    writeFileSync(join(SERVICE_DIR, "RELEASE_NOTES.md"), note, { flag: "a" });
    return { output: { released: true, version: "1.1.0" } };
  },
};

let notifyAttempts = 0;

const notifyStakeholdersNode: PlanNode = {
  id: "notify-stakeholders",
  name: "Notify stakeholders of release",
  phase: "release",
  dependsOn: ["release"],
  retryPolicy: { maxAttempts: 3, backoffMs: 200 },
  run: async () => {
    // Simulated: a real deployment posts to a Slack/Teams webhook here. Modeled
    // as flaky on purpose — this is the one node in the demo scenarios that
    // exercises the retry mechanism live (not just in the engine unit tests),
    // standing in for the transient network failures webhook calls actually see.
    notifyAttempts += 1;
    if (notifyAttempts < 2) throw new Error("simulated webhook timeout calling notification service");
    return { output: { notified: true, attemptsNeeded: notifyAttempts } };
  },
};

export const nodes: PlanNode[] = [
  requirementsNode,
  impactAnalysisNode,
  fixRateLimiterNode,
  addBatchEndpointNode,
  testingNode,
  documentationNode,
  releaseNode,
  notifyStakeholdersNode,
];
