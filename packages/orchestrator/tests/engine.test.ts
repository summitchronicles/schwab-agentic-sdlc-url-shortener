import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRun, resolveApproval, resumeRun, runEngine } from "../src/engine.js";
import { fail, pass, policy } from "../src/gates.js";
import type { PlanNode } from "../src/types.js";

let runsRoot: string;

beforeEach(() => {
  runsRoot = mkdtempSync(join(tmpdir(), "orchestrator-test-"));
});

afterEach(() => {
  rmSync(runsRoot, { recursive: true, force: true });
});

function node(overrides: Partial<PlanNode> & Pick<PlanNode, "id" | "run">): PlanNode {
  return {
    name: overrides.id,
    phase: "implementation",
    dependsOn: [],
    ...overrides,
  };
}

describe("sequential + parallel execution", () => {
  it("runs a linear chain to completion and records decision lineage", async () => {
    const nodes: PlanNode[] = [
      node({
        id: "a",
        run: async () => ({ output: 1, decisions: [{ decision: "picked base-62", rationale: "shorter codes" }] }),
      }),
      node({ id: "b", dependsOn: ["a"], run: async (ctx) => ({ output: (ctx.artifacts.a as number) + 1 }) }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.status).toBe("completed");
    expect(result.nodeStates.a?.status).toBe("succeeded");
    expect(result.nodeStates.b?.status).toBe("succeeded");
    expect(result.context.artifacts.b).toBe(2);
    expect(result.context.decisions).toHaveLength(1);
    expect(result.metrics.successRate).toBe(1);
  });

  it("synchronizes a parallel fan-in: the join node waits for both branches", async () => {
    const order: string[] = [];
    const nodes: PlanNode[] = [
      node({ id: "root", run: async () => { order.push("root"); return { output: null }; } }),
      node({ id: "left", dependsOn: ["root"], run: async () => { order.push("left"); return { output: null }; } }),
      node({ id: "right", dependsOn: ["root"], run: async () => { order.push("right"); return { output: null }; } }),
      node({ id: "join", dependsOn: ["left", "right"], run: async () => { order.push("join"); return { output: null }; } }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.status).toBe("completed");
    expect(order[0]).toBe("root");
    expect(order[3]).toBe("join");
    expect(order.slice(1, 3).sort()).toEqual(["left", "right"]);
  });
});

describe("gates and policy guardrails", () => {
  it("blocks a node whose entry gate fails, and cascades a skip to dependents", async () => {
    const nodes: PlanNode[] = [
      node({ id: "gated", entryGate: () => fail("prerequisite artifact missing"), run: async () => ({ output: null }) }),
      node({ id: "downstream", dependsOn: ["gated"], run: async () => ({ output: null }) }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.status).toBe("failed");
    expect(result.nodeStates.gated?.status).toBe("blocked_gate");
    expect(result.nodeStates.downstream?.status).toBe("skipped");
  });

  it("blocks a node that fails a security policy check", async () => {
    const nodes: PlanNode[] = [
      node({
        id: "risky",
        policyChecks: [policy("security", "no-plaintext-secrets", () => fail("hardcoded API key detected"))],
        run: async () => ({ output: null }),
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.nodeStates.risky?.status).toBe("blocked_policy");
    expect(result.nodeStates.risky?.policyFailures?.[0]).toContain("security:no-plaintext-secrets");
    expect(result.status).toBe("failed");
  });

  it("passes when policy checks succeed", async () => {
    const nodes: PlanNode[] = [
      node({ id: "ok", policyChecks: [policy("compliance", "changelog-present", () => pass())], run: async () => ({ output: null }) }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);
    expect(result.status).toBe("completed");
  });
});

describe("retries, rollback, and safe-stop", () => {
  it("retries a flaky node up to the bound, then succeeds and records MTTR", async () => {
    let calls = 0;
    const nodes: PlanNode[] = [
      node({
        id: "flaky",
        retryPolicy: { maxAttempts: 3, backoffMs: 1 },
        run: async () => {
          calls += 1;
          if (calls < 3) throw new Error("transient failure");
          return { output: "ok" };
        },
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.nodeStates.flaky?.status).toBe("succeeded");
    expect(result.nodeStates.flaky?.attempts).toBe(3);
    expect(result.metrics.totalRetries).toBe(2);
    expect(result.metrics.mttrMs).not.toBeNull();
  });

  it("rolls back and safe-stops when retries are exhausted, without aborting an independent branch", async () => {
    let independentRan = false;
    const nodes: PlanNode[] = [
      node({
        id: "doomed",
        retryPolicy: { maxAttempts: 2, backoffMs: 1 },
        run: async () => {
          throw new Error("permanent failure");
        },
        rollback: async () => {},
      }),
      node({ id: "dependent", dependsOn: ["doomed"], run: async () => ({ output: null }) }),
      node({
        id: "independent",
        run: async () => {
          independentRan = true;
          return { output: null };
        },
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.nodeStates.doomed?.status).toBe("rolled_back");
    expect(result.nodeStates.dependent?.status).toBe("skipped");
    expect(result.nodeStates.independent?.status).toBe("succeeded");
    expect(independentRan).toBe(true);
    expect(result.status).toBe("failed");
  });
});

describe("human approval checkpoints", () => {
  it("pauses at a required approval and resumes only after it's approved", async () => {
    const nodes: PlanNode[] = [
      node({
        id: "release",
        requiresApproval: true,
        approvalSummary: () => "Ship v1 to production",
        run: async () => ({ output: "released" }),
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const paused = await runEngine(nodes, { runsRoot }, run);

    expect(paused.status).toBe("awaiting_approval");
    expect(paused.nodeStates.release?.status).toBe("awaiting_approval");
    expect(paused.context.approvals.release?.status).toBe("pending");

    resolveApproval(runsRoot, run.runId, "release", "approved", "jane.reviewer");
    const resumed = await runEngine(nodes, { runsRoot }, resumeRun(runsRoot, run.runId));

    expect(resumed.status).toBe("completed");
    expect(resumed.nodeStates.release?.status).toBe("succeeded");
  });

  it("fails the node immediately when the approval is rejected, without ever running it", async () => {
    let ran = false;
    const nodes: PlanNode[] = [
      node({
        id: "release",
        requiresApproval: true,
        run: async () => {
          ran = true;
          return { output: "released" };
        },
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    await runEngine(nodes, { runsRoot }, run);
    resolveApproval(runsRoot, run.runId, "release", "rejected", "jane.reviewer", "not ready");
    const resumed = await runEngine(nodes, { runsRoot }, resumeRun(runsRoot, run.runId));

    expect(resumed.nodeStates.release?.status).toBe("failed");
    expect(resumed.nodeStates.release?.lastError).toContain("not ready");
    expect(ran).toBe(false);
  });
});

describe("dynamic re-planning", () => {
  it("activates a dormant node once an upstream stage's output makes it eligible", async () => {
    const nodes: PlanNode[] = [
      node({
        id: "design",
        run: async () => ({ output: { needsHardeningPass: true } }),
      }),
      node({
        id: "extra-hardening",
        dependsOn: ["design"],
        activationCondition: (ctx) => Boolean((ctx.artifacts.design as { needsHardeningPass?: boolean })?.needsHardeningPass),
        run: async () => ({ output: "hardened" }),
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.status).toBe("completed");
    expect(result.nodeStates["extra-hardening"]?.status).toBe("succeeded");
  });

  it("retires a dormant node as not_applicable once its dependency chain concludes without the condition firing", async () => {
    const nodes: PlanNode[] = [
      node({ id: "design", run: async () => ({ output: { needsHardeningPass: false } }) }),
      node({
        id: "extra-hardening",
        dependsOn: ["design"],
        activationCondition: (ctx) => Boolean((ctx.artifacts.design as { needsHardeningPass?: boolean })?.needsHardeningPass),
        run: async () => ({ output: "hardened" }),
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.status).toBe("completed");
    expect(result.nodeStates["extra-hardening"]?.status).toBe("not_applicable");
  });

  it("does not let an inactive optional branch block a sibling that doesn't depend on it", async () => {
    const nodes: PlanNode[] = [
      node({ id: "design", run: async () => ({ output: { expanded: false } }) }),
      node({
        id: "optional-feature",
        dependsOn: ["design"],
        activationCondition: (ctx) => Boolean((ctx.artifacts.design as { expanded?: boolean })?.expanded),
        run: async () => ({ output: "built optional feature" }),
      }),
      node({ id: "baseline-feature", dependsOn: ["design"], run: async () => ({ output: "built baseline" }) }),
      node({
        id: "release",
        dependsOn: ["baseline-feature", "optional-feature"],
        run: async () => ({ output: "released" }),
      }),
    ];
    const run = createRun("test", { title: "t", rawRequest: "r" });
    const result = await runEngine(nodes, { runsRoot }, run);

    expect(result.nodeStates["optional-feature"]?.status).toBe("not_applicable");
    expect(result.nodeStates["baseline-feature"]?.status).toBe("succeeded");
    expect(result.nodeStates.release?.status).toBe("succeeded");
    expect(result.status).toBe("completed");
  });
});
