import type { GateResult, PolicyCheckResult, PolicyCategory, RunContext } from "./types.js";

export function pass(): GateResult {
  return { pass: true };
}

export function fail(reason: string): GateResult {
  return { pass: false, reason };
}

export function policy(
  category: PolicyCategory,
  name: string,
  fn: (ctx: RunContext) => GateResult
): (ctx: RunContext) => PolicyCheckResult {
  return (ctx: RunContext) => ({ ...fn(ctx), category, name });
}
