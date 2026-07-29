#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, runEngine } from "./engine.js";
import { loadRun, runExists } from "./store.js";
import type { PlanNode, RequirementSpec } from "./types.js";

interface ScenarioModule {
  id: string;
  requirement: RequirementSpec;
  nodes: PlanNode[];
}

const RUNS_ROOT = resolve(process.cwd(), "scenarios/runs");

async function loadScenario(path: string): Promise<ScenarioModule> {
  const mod = await import(pathToFileURL(resolve(process.cwd(), path)).href);
  const scenario = (mod.default ?? mod) as ScenarioModule;
  if (!scenario.nodes || !scenario.requirement) {
    throw new Error(`Scenario module ${path} must export { id, requirement, nodes }`);
  }
  return scenario;
}

function printRunSummary(run: Awaited<ReturnType<typeof runEngine>>): void {
  console.log(`\nRun ${run.runId} (${run.scenario}) -> ${run.status.toUpperCase()}`);
  console.log("Nodes:");
  for (const [id, state] of Object.entries(run.nodeStates)) {
    const node = run.nodes[id];
    console.log(
      `  [${state.status.padEnd(17)}] ${id.padEnd(24)} ${node?.phase.padEnd(15)} attempts=${state.attempts}${
        state.lastError ? ` error="${state.lastError}"` : ""
      }`
    );
  }
  const pendingApprovals = Object.values(run.context.approvals).filter((a) => a.status === "pending");
  if (pendingApprovals.length > 0) {
    console.log("\nPending approvals:");
    for (const a of pendingApprovals) {
      console.log(`  - ${a.nodeId}: ${a.summary}`);
    }
    console.log(
      `\nResolve with: npm run orchestrator -- approve <scenario> ${run.runId} <nodeId> --approve|--reject --approver "<name>" [--comment "..."]`
    );
  }
  console.log("\nMetrics:");
  console.log(`  successRate=${(run.metrics.successRate * 100).toFixed(1)}%`);
  console.log(`  retryFrequency=${run.metrics.retryFrequency.toFixed(2)} rollbackFrequency=${run.metrics.rollbackFrequency.toFixed(2)}`);
  console.log(`  mttrMs=${run.metrics.mttrMs ?? "n/a"} endToEndLatencyMs=${run.metrics.endToEndLatencyMs ?? "n/a (still open)"}`);
  console.log(`\nAudit log: scenarios/runs/${run.runId}/audit.jsonl`);
  console.log(`State:     scenarios/runs/${run.runId}/state.json\n`);
}

function flag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === "run") {
    const [scenarioPath, maybeRunId] = args;
    if (!scenarioPath) throw new Error("Usage: orchestrator run <scenarioPath> [runId]");
    const scenario = await loadScenario(scenarioPath);

    const runId = maybeRunId ?? randomUUID();
    const run = runExists(RUNS_ROOT, runId) ? loadRun(RUNS_ROOT, runId) : createRun(scenario.id, scenario.requirement, runId);

    const result = await runEngine(scenario.nodes, { runsRoot: RUNS_ROOT }, run);
    printRunSummary(result);
    return;
  }

  if (command === "resume") {
    const [scenarioPath, runId] = args;
    if (!scenarioPath || !runId) throw new Error("Usage: orchestrator resume <scenarioPath> <runId>");
    const scenario = await loadScenario(scenarioPath);
    const run = loadRun(RUNS_ROOT, runId);
    const result = await runEngine(scenario.nodes, { runsRoot: RUNS_ROOT }, run);
    printRunSummary(result);
    return;
  }

  if (command === "approve") {
    const [scenarioPath, runId, nodeId, ...rest] = args;
    if (!scenarioPath || !runId || !nodeId) {
      throw new Error('Usage: orchestrator approve <scenarioPath> <runId> <nodeId> --approve|--reject --approver "name" [--comment "..."]');
    }
    const decision = rest.includes("--reject") ? "rejected" : "approved";
    const approver = flag(rest, "--approver") ?? "unspecified-reviewer";
    const comment = flag(rest, "--comment");

    const { resolveApproval } = await import("./engine.js");
    resolveApproval(RUNS_ROOT, runId, nodeId, decision, approver, comment);
    console.log(`Approval for ${nodeId} on run ${runId}: ${decision} (by ${approver})`);
    console.log(`Resume with: npm run orchestrator -- resume ${scenarioPath} ${runId}`);
    return;
  }

  if (command === "status") {
    const [runId] = args;
    if (!runId) throw new Error("Usage: orchestrator status <runId>");
    const run = loadRun(RUNS_ROOT, runId);
    printRunSummary(run);
    return;
  }

  console.log(`Unknown or missing command: ${command ?? "(none)"}

Usage:
  orchestrator run <scenarioPath> [runId]
  orchestrator resume <scenarioPath> <runId>
  orchestrator approve <scenarioPath> <runId> <nodeId> --approve|--reject --approver "name" [--comment "..."]
  orchestrator status <runId>
`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error("orchestrator error:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
