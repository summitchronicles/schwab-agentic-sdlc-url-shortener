// Core types for the agentic SDLC orchestration engine.
// The engine is deliberately domain-agnostic: scenarios (greenfield/brownfield/ambiguous)
// plug in as PlanNode graphs, the engine only knows about gates, policy, retries, and state.

export type NodeId = string;

export type Phase =
  | "requirements"
  | "design"
  | "implementation"
  | "testing"
  | "documentation"
  | "release";

export type NodeStatus =
  | "pending"
  | "blocked_gate"
  | "blocked_policy"
  | "awaiting_approval"
  | "running"
  | "retrying"
  | "succeeded"
  | "failed"
  | "rolled_back"
  | "skipped"
  /** Permanently dormant: its activationCondition never became true and its
   * own dependency chain has concluded, so it will never run. Distinct from
   * "skipped" (which means a real upstream failure cascaded) so that sibling
   * branches which don't depend on this optional node aren't penalized for
   * a re-plan decision that simply didn't need it. */
  | "not_applicable";

export interface RequirementSpec {
  title: string;
  rawRequest: string;
  normalized?: string;
  ambiguities?: string[];
  assumptions?: string[];
  outOfScope?: string[];
}

export interface DecisionRecord {
  timestamp: string;
  nodeId: NodeId;
  decision: string;
  rationale: string;
}

export interface ApprovalRecord {
  nodeId: NodeId;
  status: "pending" | "approved" | "rejected";
  requestedAt: string;
  resolvedAt?: string;
  approver?: string;
  comment?: string;
  summary: string;
}

/** Shared, cross-stage state. Persisted to disk after every transition. */
export interface RunContext {
  runId: string;
  scenario: string;
  createdAt: string;
  requirement: RequirementSpec;
  artifacts: Record<string, unknown>;
  decisions: DecisionRecord[];
  approvals: Record<NodeId, ApprovalRecord>;
}

export type GateResult = { pass: true } | { pass: false; reason: string };

export type PolicyCategory = "security" | "compliance" | "change-control";

export type PolicyCheckResult = GateResult & {
  category: PolicyCategory;
  name: string;
};

export type PolicyCheck = (ctx: RunContext) => PolicyCheckResult;

export interface RetryPolicy {
  maxAttempts: number;
  backoffMs: number;
}

export interface StageResult {
  output?: unknown;
  decisions?: Array<Pick<DecisionRecord, "decision" | "rationale">>;
}

export interface PlanNode {
  id: NodeId;
  name: string;
  phase: Phase;
  dependsOn: NodeId[];
  /** Nodes sharing a parallelGroup execute concurrently once their deps clear. */
  parallelGroup?: string;
  requiresApproval?: boolean;
  approvalSummary?: (ctx: RunContext) => string;
  entryGate?: (ctx: RunContext) => GateResult;
  exitGate?: (ctx: RunContext, output: unknown) => GateResult;
  policyChecks?: PolicyCheck[];
  retryPolicy?: RetryPolicy;
  /**
   * If set, this node is dormant until the condition evaluates true against
   * live context (e.g. a prior stage decided a rollback path or extra hardening
   * pass is needed). The engine re-evaluates dormant nodes after every wave,
   * activating them once eligible — this is the dynamic re-planning mechanism.
   * Nodes with no condition are active from the start of the run.
   */
  activationCondition?: (ctx: RunContext) => boolean;
  run: (ctx: RunContext) => Promise<StageResult>;
  rollback?: (ctx: RunContext) => Promise<void>;
}

export interface NodeState {
  id: NodeId;
  status: NodeStatus;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  firstFailedAt?: string;
  lastError?: string;
  gateFailures?: string[];
  policyFailures?: string[];
}

export interface RunMetrics {
  totalNodes: number;
  succeeded: number;
  failed: number;
  rolledBack: number;
  totalRetries: number;
  /** Mean time to recover: avg wall-clock time between a node's first failed
   *  attempt and its eventual success, across nodes that needed >1 attempt. */
  mttrMs: number | null;
  successRate: number;
  retryFrequency: number;
  rollbackFrequency: number;
  startedAt: string;
  finishedAt?: string;
  endToEndLatencyMs?: number;
}

export type RunStatus =
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "blocked";

export interface PersistedRun {
  runId: string;
  scenario: string;
  status: RunStatus;
  context: RunContext;
  nodes: Record<NodeId, PlanNodeSnapshot>;
  nodeStates: Record<NodeId, NodeState>;
  metrics: RunMetrics;
}

/** PlanNode minus its function fields, for JSON persistence. */
export type PlanNodeSnapshot = Omit<
  PlanNode,
  "entryGate" | "exitGate" | "policyChecks" | "run" | "rollback" | "approvalSummary"
> & { entryGateDefined: boolean; exitGateDefined: boolean };

export interface AuditEvent {
  timestamp: string;
  runId: string;
  nodeId?: NodeId;
  type:
    | "run_started"
    | "node_entry_gate"
    | "node_policy_check"
    | "node_approval_requested"
    | "node_approval_resolved"
    | "node_attempt"
    | "node_succeeded"
    | "node_failed"
    | "node_retrying"
    | "node_rolled_back"
    | "replan_injected"
    | "run_blocked"
    | "run_completed"
    | "run_failed";
  detail: Record<string, unknown>;
}
