# Testing Approach, Limitations, and Trade-offs

## Testing approach

Two independent test surfaces, both real (no test doubles standing in for the thing under test):

**`packages/orchestrator/tests/engine.test.ts` (12 tests)** — exercises the engine mechanics directly, against
minimal synthetic plans, because these are infrastructure-level guarantees that need to be proven in isolation
rather than hoped-for as a side effect of the scenarios happening to work:
- sequential chains and parallel fan-out/fan-in with synchronization
- entry-gate blocking and its cascade to dependents
- policy-check blocking (security/compliance categories)
- bounded retry-then-succeed, with MTTR computed correctly
- retry-exhausted rollback with safe-stop (an unrelated parallel branch keeps running)
- approval pause → resolve → resume, for both the approved and rejected paths
- dynamic re-planning: a dormant node activating once its condition is met, and — the case that actually
  drove an engine fix during this build — a dormant node being retired as `not_applicable` without blocking a
  sibling that doesn't depend on it

**`packages/service/tests/*.test.ts` (47 tests)** — a mix of unit tests (`validation.test.ts`, `store.test.ts`,
the `rateLimiter.test.ts` `sweepExpired` tests, the store-level half of `uniqueVisitors.test.ts`) and HTTP
integration tests via supertest (`shortener.test.ts`, `batchShorten.test.ts`, `analyticsExport.test.ts`, the
HTTP half of `uniqueVisitors.test.ts`). Every endpoint has both a happy-path and at least one error-path test
(validation failures, 404s, 409 alias conflicts, 410 expiry, 429 rate limiting, malformed JSON).

**Orchestrated verification, not just hand-run tests**: every scenario's `testing` node shells out to the real
`vitest run` and gates release on the actual exit code (`scenarios/*.ts`, `testingNode.exitGate`). Several
implementation nodes also carry their own `exitGate` that re-reads the file they just wrote from disk to
confirm the patch landed (e.g., brownfield's `fix-rate-limiter-leak` checks for the exported `sweepExpired`
function; ambiguous's `impl-csv-export` checks `app.ts` was actually patched to mount the new router). This
means a scenario claiming success is claiming something that was independently re-checked, not just "the code
I wrote didn't throw."

## Why retry/rollback/policy-block aren't forced to fail live in every scenario

The three scenario runs mostly show green pipelines, by design: the code is correct, so the gates pass. The
one deliberate exception is brownfield's `notify-stakeholders` node, which simulates a flaky webhook call
(clearly commented as synthetic) specifically to show retry-then-succeed and MTTR computation happening in a
live run, not only in `engine.test.ts`. Manufacturing additional failures elsewhere in the "real" scenarios —
e.g., deliberately shipping a broken file just so a policy check would catch it — was considered and rejected:
it would misrepresent working code as broken for demo purposes. The engine's failure-handling paths are
instead proven exhaustively and directly in the unit suite, which is the more honest and more common way
resilience infrastructure is actually validated (chaos/fault-injection tests, not waiting for a real outage).

## Limitations

- **Storage is in-memory and single-process.** State is lost on restart and doesn't scale past one instance.
  `UrlStore` is an interface specifically so this is a contained, single-file swap later (see below).
- **Rate limiting is per-process.** The fixed-window limiter's `windows` map (now leak-fixed, see the
  brownfield scenario) lives in one process's memory; behind multiple instances or a load balancer, a client
  could get `max` requests per instance rather than globally.
- **Unique-visitor counting is an approximation.** It dedupes by a hash of the client IP, which conflates
  visitors behind NAT/shared IPs and double-counts a visitor who changes networks. It is explicitly documented
  in `docs/ambiguous/design.md` as dedup-only, not identity or anonymization.
- **No authentication/authorization anywhere.** Anyone can shorten a URL, and anyone who knows a code can read
  its analytics. This was called out explicitly as out-of-scope in the requirements stage of every scenario,
  not silently ignored.
- **The orchestrator has no distributed coordination.** It assumes one operator driving one run at a time
  against a local filesystem; concurrent `run`/`approve` invocations against the same run-id could race on
  `state.json`. Fine for this prototype and for a single engineer's workflow; a production version of this
  orchestrator would need a real datastore with optimistic concurrency control for the run state.
- **The security policy check is a regex scan, not a real SAST tool.** It catches obviously-hardcoded secrets
  (AWS-key-shaped strings, PEM blocks, `password = "..."` literals) and nothing more sophisticated. It's
  presented as a real, functioning guardrail — which it is — not as a claim of comprehensive security coverage.
- **`npm audit` reports 5 vulnerabilities**, all transitively from `vitest`'s bundled `esbuild`/`vite` (a
  dev-server-only issue — it lets a malicious website make requests to a *running local dev server*, which
  isn't part of this prototype's threat model). Left as-is rather than force-upgrading to a breaking `vitest`
  major mid-build; flagged here rather than silently ignored.
- **The brownfield bug fix isn't visible as a git diff.** All three scenarios were run to completion — which
  meant their `run()` functions had already patched the real source files on disk — *before* any of it was
  committed. So `git log --follow -- packages/service/src/infra/rateLimiter.ts` shows the file appearing once,
  already fixed, not a "leaky version, then a fix" pair of commits. The bug-fix narrative is fully evidenced —
  `docs/brownfield/impact-analysis.md` documents what was found and why, and `scenarios/runs/brownfield-run-1/`
  has the full audit trail of the fix actually being applied and verified — but a reviewer specifically looking
  for "show me the diff" in git history won't find one for this change. Worth knowing before being asked.
- **Re-running a scenario (including via `scripts/replay-all-scenarios.ts`) rewrites shared docs/changelog
  files, not just an isolated run directory.** `scenarios/runs/<run-id>/` is properly per-run and never
  collides. But `docs/brownfield/impact-analysis.md`, `RELEASE_NOTES.md`, and similar files are written by
  path, not by run-id, so re-running touches them again with a fresh timestamp — and, in impact-analysis.md's
  case, a *different* finding, because by a second run the rate-limiter fix is already in place, so the live
  grep-check correctly reports "already has an eviction path" instead of the original "has no eviction path"
  discovery. This was caught by actually running the replay script and diffing the result, not assumed away:
  the two affected files were reverted afterward so the canonical discovery narrative stays intact. Anyone
  re-running scenarios for their own testing should expect this and `git checkout` those paths afterward if a
  clean diff matters to them.

## Trade-offs made deliberately

| Trade-off | What we gave up | What we got |
|---|---|---|
| In-memory storage | Durability, multi-instance scaling | Zero infra to run the prototype; a clean interface boundary for the real swap |
| Regex-based secret scan instead of a real SAST tool | Depth of security coverage | A guardrail that's actually wired into the release gate and actually fires, today, with zero new dependencies |
| Orchestrator persists to local JSON files, not a database | Concurrent-run safety, distributed operation | Simplicity, and the audit trail is trivially human-readable/greppable for this assignment's evidence requirement |
| One live retry demo (simulated) instead of forcing failures throughout | Fewer "look, it failed!" moments in the scenario transcripts | Scenario evidence that reflects what the code actually does, with the failure-path mechanics proven separately and exhaustively in unit tests |
| Custom aliases, batch shorten, and CSV export added as scoped extensions rather than declining anything not literally in the original one-line requests | Strict adherence to the letter of vague requests | Requirements that are actually useful, with every extension explicitly logged as an assumption/decision rather than snuck in silently |
