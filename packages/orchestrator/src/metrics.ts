import type { NodeState, RunMetrics } from "./types.js";

/** Recomputed from node states after every transition — always a fresh snapshot,
 * never incrementally drifted, so it can't get out of sync with reality. */
export function computeMetrics(
  nodeStates: Record<string, NodeState>,
  startedAt: string,
  finishedAt?: string
): RunMetrics {
  const states = Object.values(nodeStates);
  const totalNodes = states.length;
  const succeeded = states.filter((s) => s.status === "succeeded").length;
  const failed = states.filter((s) => s.status === "failed").length;
  const rolledBack = states.filter((s) => s.status === "rolled_back").length;
  const totalRetries = states.reduce((sum, s) => sum + Math.max(0, s.attempts - 1), 0);

  const recovered = states.filter(
    (s) => s.status === "succeeded" && s.firstFailedAt && s.finishedAt
  );
  const mttrMs =
    recovered.length === 0
      ? null
      : recovered.reduce((sum, s) => {
          const recoveredAt = new Date(s.finishedAt as string).getTime();
          const firstFail = new Date(s.firstFailedAt as string).getTime();
          return sum + (recoveredAt - firstFail);
        }, 0) / recovered.length;

  const terminal = states.filter((s) =>
    ["succeeded", "failed", "rolled_back", "skipped"].includes(s.status)
  ).length;

  return {
    totalNodes,
    succeeded,
    failed,
    rolledBack,
    totalRetries,
    mttrMs,
    successRate: terminal === 0 ? 0 : succeeded / terminal,
    retryFrequency: totalNodes === 0 ? 0 : totalRetries / totalNodes,
    rollbackFrequency: totalNodes === 0 ? 0 : rolledBack / totalNodes,
    startedAt,
    finishedAt,
    endToEndLatencyMs: finishedAt
      ? new Date(finishedAt).getTime() - new Date(startedAt).getTime()
      : undefined,
  };
}
