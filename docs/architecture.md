# Architecture Overview

This repository has two independent halves that meet at one seam:

1. **`packages/orchestrator`** — a domain-agnostic agentic SDLC orchestration engine. It knows nothing about
   URL shorteners; it knows about dependency graphs, gates, policy, retries, approvals, and audit trails.
2. **`packages/service`** — the URL shortener itself: a real, runnable Express + TypeScript API.
3. **`scenarios/*.ts`** — the seam. Each scenario file is a plan (a set of `PlanNode`s) that the orchestrator
   executes, and whose `run()` functions perform real actions against `packages/service` — reading and writing
   its actual source files, running its actual test suite, hitting a real in-process instance of it over HTTP.

The orchestrator is the "critical differentiator" the assignment calls out, so most of this document is about it.

## Why a real DAG engine instead of a linear script

A linear script (`step1(); step2(); step3();`) cannot express: two independent workstreams that run
concurrently and are synchronized by a later step; a step that only exists in the plan under certain
conditions; a step that pauses for a human and resumes later, possibly in a different process; a step that
retries transient failures but gives up and rolls back after a bound; or an audit trail that survives the
process crashing mid-run. All of these are explicit requirements in the assignment, and all of them are
awkward-to-impossible to bolt onto a script after the fact. The engine in `packages/orchestrator/src/engine.ts`
treats them as first-class concepts instead.

## Core model

### The plan is a catalog, not a fixed list

A scenario exports `nodes: PlanNode[]` — the **full catalog** of everything that could possibly run, including
nodes that might never activate. Each `PlanNode` has:

- `id`, `name`, `phase` (`requirements` | `design` | `implementation` | `testing` | `documentation` | `release`)
- `dependsOn: NodeId[]` — the dependency edges
- `parallelGroup?` — cosmetic grouping for nodes that run concurrently (the engine parallelizes based on
  `dependsOn` alone; the group label is for humans reading the run output)
- `entryGate?` / `exitGate?` — synchronous checks before/after `run()`
- `policyChecks?` — named, categorized guardrails (`security` | `compliance` | `change-control`)
- `requiresApproval?` / `approvalSummary?` — human checkpoint
- `retryPolicy?` — `{ maxAttempts, backoffMs }`
- `rollback?` — invoked when retries are exhausted
- `activationCondition?` — the node stays **dormant** (absent from the active run) until this predicate over
  live context returns true
- `run(ctx)` — the actual work, returning `{ output, decisions? }`

A run's persisted state (`scenarios/runs/<runId>/state.json`) only tracks **which catalog nodes are currently
active** plus the shared `RunContext`. The catalog itself is never persisted — it's re-derived by re-importing
the scenario module. This is what makes pause/resume across separate process invocations work correctly: the
CLI's `run`/`resume`/`approve` commands are three separate `node` processes, and each one reloads the full
catalog fresh.

### Execution loop

Each iteration of the engine's loop does four things, in order, until nothing changes:

1. **Activate** any dormant node whose `activationCondition` now holds.
2. **Run** every node that's `pending` and whose dependencies have all resolved (see below), in parallel via
   `Promise.all` — this is the "support sequential and parallel paths with synchronization" requirement: a
   node with one dependency runs sequentially after it; several nodes sharing a dependency run concurrently;
   a node depending on several of those is the synchronization point.
2. **Skip** any pending node whose dependency chain hit a real failure (cascading "safe-stop": failed
   branches propagate a block downstream, but sibling branches that don't depend on the failure keep running).
3. **Retire** any dormant node whose *own* dependency chain has fully concluded without its condition ever
   firing — this is a `not_applicable` node (see below), not a failure.

"Dependencies have resolved" means each upstream id is either `succeeded` **or** `not_applicable`. That
`not_applicable` status is the mechanism behind dynamic re-planning: a node can declare a dependency on an
*optional* branch of the plan, and if that branch was never activated, the dependency is satisfied vacuously
instead of blocking forever. This is exercised for real in the ambiguous scenario (see below) and is covered
by dedicated unit tests in `packages/orchestrator/tests/engine.test.ts`.

### Human approval checkpoints

Setting `requiresApproval: true` on a node makes the engine stop before running it: it writes a pending
`ApprovalRecord` (with a human-readable `approvalSummary`) into the shared context, marks the node
`awaiting_approval`, persists state, and returns. The run only proceeds after a separate `orchestrator approve`
invocation resolves that record (approved or rejected) and a subsequent `resume` reloads the run. A rejected
approval fails the node **without ever calling `run()`** — the human's "no" is final, not a suggestion.

Both scenarios in this repo put an approval gate before `release`. The ambiguous scenario puts a *second* one
at `requirements` — proving the checkpoint mechanism isn't hardwired to "the end of the pipeline"; it can gate
whatever decision actually carries risk, including "which of two interpretations of a vague request do we
build."

### Bounded retries, rollback, and safe-stop

A node's `run()` is retried up to `retryPolicy.maxAttempts` with `backoffMs` between attempts. If the budget is
exhausted: `rollback(ctx)` runs if defined (status becomes `rolled_back`), otherwise the node just `failed`.
Either way, the node is terminal, dependents cascade-skip, and — critically — **independent branches that
don't depend on the failure keep running** (proven in `engine.test.ts`'s "safe-stop" test: a doomed node with
its own dependent skips, while a sibling with no relation to it still succeeds). This is what "safe-stop"
means here: contain the blast radius to the affected subgraph, don't halt the whole run.

The brownfield scenario's `notify-stakeholders` node exercises retry live (not just in unit tests): it
simulates a flaky webhook call, clearly commented as a simulated external dependency, and needed 2 of its 3
allowed attempts in the actual recorded run (`scenarios/runs/brownfield-run-1/`).

### Policy guardrails

`policyChecks` run before `run()`, after the entry gate. Each check is `(ctx) => { pass, category, name,
reason? }`. All three scenarios' `release` nodes carry real checks, not mocks:

- **security**: `scenarios/lib/securityScan.ts` greps the actual service source for hardcoded-secret shapes
  (AWS keys, password/API-key assignments, PEM blocks) — a real static scan, however small.
- **compliance**: verifies the documentation stage actually produced an artifact.
- **change-control**: verifies the testing stage reported a clean exit code before release is allowed to run.

The brownfield scenario adds a fourth, specific to that change: it re-reads the generated batch-endpoint
source and fails release if the size-cap constant it depends on for DoS protection isn't present.

### Audit trail and observability

Every gate check, policy result, attempt, retry, approval request/resolution, and terminal outcome is appended
to `scenarios/runs/<runId>/audit.jsonl` — one JSON object per line, append-only (never rewritten), so the trail
can't be silently edited after the fact. `state.json` in the same directory is the current snapshot: node
statuses, the full shared context (artifacts, decision lineage, approvals), and computed metrics. Both files
are committed to this repo for all four recorded runs as evidence, not just described in prose.

### Reliability metrics

`packages/orchestrator/src/metrics.ts` recomputes, from node states, on every save (never incrementally
drifted): success rate, retry frequency, rollback frequency, MTTR (mean time between a node's first failed
attempt and its eventual success, across nodes that needed it), and end-to-end latency. See
`scenarios/runs/brownfield-run-1/state.json` for a real MTTR value (202ms) produced by the live retry demo.

## The seam: how scenarios touch the real service

Scenario `run()` functions do real work, not simulate it:

- `docs/*.md` files are generated by `writeFileSync` calls inside `requirements`/`design`/`documentation`
  nodes — the requirement specs, ADRs, and impact analyses in this repo were produced by orchestrated runs,
  not written by hand afterward.
- Implementation nodes patch `packages/service/src/**` files directly (full-file rewrites or targeted string
  replacements), then their `exitGate`s re-read those files from disk to verify the patch actually landed
  before the plan is allowed to proceed.
- The `testing` node in every scenario shells out to the real `vitest run` in `packages/service` and gates on
  the actual exit code — it is not possible for this pipeline to report "tests passed" while the suite is red.
- Implementation nodes for API-facing work (greenfield's `impl-api`/`impl-analytics`) boot a real Express
  server on an ephemeral port and hit it with `fetch()` as a live smoke check, before the full suite runs.

## Key decisions and their rationale

| Decision | Rationale |
|---|---|
| Orchestrator persists only "which nodes are active" + shared context, not the full catalog | Keeps resumability correct across process boundaries without serializing closures |
| `not_applicable` is a distinct status from `skipped` | A cascading failure must block dependents; an unchosen optional branch must not — conflating them breaks OR-style joins (see `engine.test.ts`) |
| Approval resolution and resumption are separate CLI invocations | Mirrors how a real human-in-the-loop gate works — the reviewer isn't blocking the same process, and the state must survive that gap |
| Retry/rollback/policy mechanics are proven mainly via unit tests, with one live retry demo | Fabricating failures throughout the "real" scenarios to force every mechanism to fire live would misrepresent the actual (working) code; the engine's correctness is verified exhaustively in `engine.test.ts` instead, matching how resilience code is normally validated |
| Storage is behind a `UrlStore` interface, in-memory for this prototype | Swapping to Postgres/Redis is a new class, not a rewrite (see `docs/testing-and-tradeoffs.md`) |
| Short codes are cryptographically random, not sequential | A sequential/incrementing scheme lets anyone enumerate the entire URL table |
