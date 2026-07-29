import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PersistedRun } from "./types.js";

/** Where a run's state.json and audit.jsonl live. Kept out of the engine so
 * the on-disk layout can change without touching execution logic. */
export function runDir(runsRoot: string, runId: string): string {
  return join(runsRoot, runId);
}

export function statePath(runsRoot: string, runId: string): string {
  return join(runDir(runsRoot, runId), "state.json");
}

export function auditPath(runsRoot: string, runId: string): string {
  return join(runDir(runsRoot, runId), "audit.jsonl");
}

export function saveRun(runsRoot: string, run: PersistedRun): void {
  const path = statePath(runsRoot, run.runId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(run, null, 2), "utf-8");
}

export function loadRun(runsRoot: string, runId: string): PersistedRun {
  const path = statePath(runsRoot, runId);
  if (!existsSync(path)) {
    throw new Error(`No run found with id "${runId}" at ${path}`);
  }
  return JSON.parse(readFileSync(path, "utf-8")) as PersistedRun;
}

export function runExists(runsRoot: string, runId: string): boolean {
  return existsSync(statePath(runsRoot, runId));
}
