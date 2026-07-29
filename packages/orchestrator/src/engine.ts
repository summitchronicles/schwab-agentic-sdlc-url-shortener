import { randomUUID } from "node:crypto";
import { AuditLog } from "./audit.js";
import { computeMetrics } from "./metrics.js";
import { auditPath, loadRun, runExists, saveRun } from "./store.js";
import type {
  NodeId,
  NodeState,
  PersistedRun,
  PlanNode,
  RequirementSpec,
  RunContext,
  RunStatus,
} from "./types.js";

const BLOCKED: NodeState["status"][] = ["blocked_gate", "blocked_policy"];
/** Terminal statuses that indicate a real failure and should cascade a
 * blocking skip to dependents. "not_applicable" is terminal but benign —
 * see the NodeStatus doc comment — so it's deliberately excluded here. */
const BLOCKING_TERMINAL: NodeState["status"][] = ["failed", "rolled_back", "skipped", ...BLOCKED];
const TERMINAL: NodeState["status"][] = [...BLOCKING_TERMINAL, "succeeded", "not_applicable"];

function depSatisfied(status: NodeState["status"] | undefined): boolean {
  return status === "succeeded" || status === "not_applicable";
}

function now(): string {
  return new Date().toISOString();
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function getState(run: PersistedRun, id: NodeId): NodeState {
  const state = run.nodeStates[id];
  if (!state) throw new Error(`Invariant violated: no state tracked for node "${id}"`);
  return state;
}

function toSnapshot(node: PlanNode) {
  return {
    id: node.id,
    name: node.name,
    phase: node.phase,
    dependsOn: node.dependsOn,
    parallelGroup: node.parallelGroup,
    requiresApproval: node.requiresApproval,
    retryPolicy: node.retryPolicy,
    entryGateDefined: Boolean(node.entryGate),
    exitGateDefined: Boolean(node.exitGate),
  };
}

export function createRun(
  scenario: string,
  requirement: RequirementSpec,
  runId: string = randomUUID()
): PersistedRun {
  const context: RunContext = {
    runId,
    scenario,
    createdAt: now(),
    requirement,
    artifacts: {},
    decisions: [],
    approvals: {},
  };
  return {
    runId,
    scenario,
    status: "running",
    context,
    nodes: {},
    nodeStates: {},
    metrics: computeMetrics({}, context.createdAt),
  };
}

/** Approve or reject a node that's paused awaiting a human decision. Resets the
 * node to `pending` so the next `run`/`resume` call re-evaluates it — approved
 * nodes proceed to execution, rejected ones fail immediately without ever running. */
export function resolveApproval(
  runsRoot: string,
  runId: string,
  nodeId: NodeId,
  decision: "approved" | "rejected",
  approver: string,
  comment?: string
): PersistedRun {
  const run = loadRun(runsRoot, runId);
  const approval = run.context.approvals[nodeId];
  if (!approval) {
    throw new Error(`Node "${nodeId}" has no pending approval on run ${runId}`);
  }
  approval.status = decision;
  approval.resolvedAt = now();
  approval.approver = approver;
  approval.comment = comment;

  const state = run.nodeStates[nodeId];
  if (state) state.status = "pending";

  const audit = new AuditLog(auditPath(runsRoot, runId));
  audit.record({
    timestamp: now(),
    runId,
    nodeId,
    type: "node_approval_resolved",
    detail: { decision, approver, comment },
  });

  saveRun(runsRoot, run);
  return run;
}

interface EngineDeps {
  runsRoot: string;
}

/** Executes (or resumes) a run against its full node catalog until it completes,
 * fails, or hits a checkpoint that needs a human decision. Catalog nodes may be
 * dormant (see `activationCondition`); the engine activates them as it goes,
 * which is what makes re-planning possible without losing resumability — the
 * catalog is always fully reconstructible from the scenario module, and only
 * "which nodes are active" plus the shared context is persisted state. */
export async function runEngine(catalog: PlanNode[], deps: EngineDeps, run: PersistedRun): Promise<PersistedRun> {
  const audit = new AuditLog(auditPath(deps.runsRoot, run.runId));
  const byId = new Map(catalog.map((n) => [n.id, n]));

  if (Object.keys(run.nodeStates).length === 0 && Object.keys(run.nodes).length === 0) {
    audit.record({ timestamp: now(), runId: run.runId, type: "run_started", detail: { scenario: run.scenario } });
  }

  const activate = (node: PlanNode) => {
    run.nodes[node.id] = toSnapshot(node);
    run.nodeStates[node.id] = { id: node.id, status: "pending", attempts: 0 };
  };

  const activateEligible = () => {
    let activatedAny = false;
    for (const node of catalog) {
      if (run.nodeStates[node.id]) continue;
      const eligible = !node.activationCondition || node.activationCondition(run.context);
      if (eligible) {
        activate(node);
        activatedAny = true;
        audit.record({
          timestamp: now(),
          runId: run.runId,
          nodeId: node.id,
          type: "replan_injected",
          detail: { reason: node.activationCondition ? "activation condition satisfied" : "initial plan" },
        });
      }
    }
    return activatedAny;
  };

  const cascadeSkips = () => {
    let changed = false;
    for (const [id, state] of Object.entries(run.nodeStates)) {
      if (state.status !== "pending") continue;
      const node = byId.get(id);
      if (!node) continue;
      const blockedDep = node.dependsOn.some((depId) => {
        const depState = run.nodeStates[depId];
        return depState && BLOCKING_TERMINAL.includes(depState.status);
      });
      if (blockedDep) {
        state.status = "skipped";
        state.finishedAt = now();
        changed = true;
      }
    }
    return changed;
  };

  /** A dormant node (has an activationCondition that's still false) whose own
   * dependency chain has fully concluded will never get another chance to
   * re-evaluate — nothing upstream is left running that could flip its
   * condition. Retiring it as "not_applicable" lets siblings that don't
   * depend on it proceed instead of waiting on a branch that was never taken. */
  const resolvePermanentlyDormant = () => {
    let changed = false;
    for (const node of catalog) {
      if (run.nodeStates[node.id]) continue;
      if (!node.activationCondition || node.activationCondition(run.context)) continue;
      const depsConcluded = node.dependsOn.every((depId) => {
        const depState = run.nodeStates[depId];
        return depState ? TERMINAL.includes(depState.status) : false;
      });
      if (depsConcluded) {
        run.nodes[node.id] = toSnapshot(node);
        run.nodeStates[node.id] = { id: node.id, status: "not_applicable", attempts: 0, finishedAt: now() };
        changed = true;
        audit.record({
          timestamp: now(),
          runId: run.runId,
          nodeId: node.id,
          type: "replan_injected",
          detail: { reason: "activation condition did not hold once its dependency chain concluded; retired as not_applicable" },
        });
      }
    }
    return changed;
  };

  const processNode = async (node: PlanNode) => {
    const state = getState(run, node.id);
    state.status = "running";
    state.startedAt = state.startedAt ?? now();

    if (node.entryGate) {
      const gate = node.entryGate(run.context);
      audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_entry_gate", detail: gate });
      if (!gate.pass) {
        state.status = "blocked_gate";
        state.gateFailures = [...(state.gateFailures ?? []), gate.reason];
        state.finishedAt = now();
        return;
      }
    }

    if (node.policyChecks?.length) {
      const results = node.policyChecks.map((check) => check(run.context));
      audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_policy_check", detail: { results } });
      const failures = results.filter((r) => !r.pass);
      if (failures.length > 0) {
        state.status = "blocked_policy";
        state.policyFailures = failures.map((f) => `[${f.category}:${f.name}] ${f.reason}`);
        state.finishedAt = now();
        return;
      }
    }

    if (node.requiresApproval) {
      const approval = run.context.approvals[node.id];
      if (!approval) {
        const newApproval = {
          nodeId: node.id,
          status: "pending" as const,
          requestedAt: now(),
          summary: node.approvalSummary?.(run.context) ?? `Approval required for "${node.name}"`,
        };
        run.context.approvals[node.id] = newApproval;
        state.status = "awaiting_approval";
        audit.record({
          timestamp: now(),
          runId: run.runId,
          nodeId: node.id,
          type: "node_approval_requested",
          detail: { summary: newApproval.summary },
        });
        return;
      }
      if (approval.status === "pending") {
        state.status = "awaiting_approval";
        return;
      }
      if (approval.status === "rejected") {
        state.status = "failed";
        state.lastError = `Rejected by ${approval.approver ?? "reviewer"}: ${approval.comment ?? "no comment"}`;
        state.finishedAt = now();
        return;
      }
      // approved -> fall through to execution
    }

    const retryPolicy = node.retryPolicy ?? { maxAttempts: 1, backoffMs: 0 };
    for (let attempt = 1; attempt <= retryPolicy.maxAttempts; attempt++) {
      state.attempts = attempt;
      audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_attempt", detail: { attempt } });
      try {
        const result = await node.run(run.context);
        if (node.exitGate) {
          const gate = node.exitGate(run.context, result.output);
          if (!gate.pass) throw new Error(`exit gate failed: ${gate.reason}`);
        }
        run.context.artifacts[node.id] = result.output;
        for (const d of result.decisions ?? []) {
          run.context.decisions.push({ timestamp: now(), nodeId: node.id, ...d });
        }
        state.status = "succeeded";
        state.finishedAt = now();
        audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_succeeded", detail: { attempt } });
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        state.lastError = message;
        state.firstFailedAt = state.firstFailedAt ?? now();
        audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_failed", detail: { attempt, message } });

        if (attempt < retryPolicy.maxAttempts) {
          state.status = "retrying";
          audit.record({
            timestamp: now(),
            runId: run.runId,
            nodeId: node.id,
            type: "node_retrying",
            detail: { nextAttempt: attempt + 1, backoffMs: retryPolicy.backoffMs },
          });
          await sleep(retryPolicy.backoffMs);
          continue;
        }

        if (node.rollback) {
          await node.rollback(run.context);
          state.status = "rolled_back";
          audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_rolled_back", detail: { finalError: message } });
        } else {
          state.status = "failed";
          audit.record({ timestamp: now(), runId: run.runId, nodeId: node.id, type: "node_failed", detail: { attempt, message, terminal: true } });
        }
        state.finishedAt = now();
        return;
      }
    }
  };

  // Main loop: activate anything now eligible, run everything ready, cascade
  // skips for anything downstream of a dead branch, repeat until stable.
  activateEligible();
  while (true) {
    const ready = catalog.filter((n) => {
      const state = run.nodeStates[n.id];
      return state?.status === "pending" && n.dependsOn.every((d) => depSatisfied(run.nodeStates[d]?.status));
    });

    if (ready.length > 0) {
      await Promise.all(ready.map((n) => processNode(n)));
      saveRun(deps.runsRoot, run);
      activateEligible();
      cascadeSkips();
      resolvePermanentlyDormant();
      continue;
    }

    const skippedAny = cascadeSkips();
    const dormantResolved = resolvePermanentlyDormant();
    if (skippedAny || dormantResolved) {
      saveRun(deps.runsRoot, run);
      continue;
    }

    const activatedAny = activateEligible();
    if (activatedAny) continue;

    break;
  }

  const states = Object.values(run.nodeStates);
  const allTerminal = states.every((s) => TERMINAL.includes(s.status));
  const anyAwaitingApproval = states.some((s) => s.status === "awaiting_approval");
  const anyBlockedOrFailed = states.some(
    (s) => BLOCKED.includes(s.status) || s.status === "failed" || s.status === "rolled_back"
  );

  let status: RunStatus;
  if (anyAwaitingApproval) status = "awaiting_approval";
  else if (allTerminal && !anyBlockedOrFailed) status = "completed";
  else if (allTerminal && anyBlockedOrFailed) status = "failed";
  else status = "blocked";

  run.status = status;
  const finishedAt = status === "completed" || status === "failed" ? now() : undefined;
  run.metrics = computeMetrics(run.nodeStates, run.context.createdAt, finishedAt);

  audit.record({
    timestamp: now(),
    runId: run.runId,
    type: status === "completed" ? "run_completed" : status === "failed" ? "run_failed" : "run_blocked",
    detail: { status, metrics: run.metrics },
  });

  saveRun(deps.runsRoot, run);
  return run;
}

export function resumeRun(runsRoot: string, runId: string): PersistedRun {
  if (!runExists(runsRoot, runId)) throw new Error(`No run found: ${runId}`);
  return loadRun(runsRoot, runId);
}
