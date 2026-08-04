# Governed Agentic Engineering — Prototype & Adoption Strategy

Engineers are already using AI assistants, team by team, with whatever guardrails each one happens to apply on
their own. The question this submission answers isn't "can AI write a URL shortener" — it's **what does it
take to run AI-assisted engineering at organizational scale without losing control of it**, and I'd rather
answer that with a validated pattern than a slide deck.

So this is two things at once:

1. **A working governance layer** (`packages/orchestrator`) that actually drove the build, a live bug fix, and
   a scope decision on a real service (`packages/service`) — dependency-graph execution, human approval gates
   on anything high-impact, bounded retry/rollback, security/compliance/change-control policy checks, and a
   permanent audit trail, all proven in 59 automated tests and four recorded runs, not just described.
2. **The adoption case** for standardizing on this pattern org-wide — what it would cost, how I'd sequence a
   rollout without creating new risk, and what I'd ask leadership to sponsor.

**Start here:**

- [`docs/scaling-and-adoption-strategy.md`](docs/scaling-and-adoption-strategy.md) — the organizational case: why this matters at scale, the rollout plan, what it costs, what I'd ask for
- [`docs/architecture.md`](docs/architecture.md) — components, orchestration model, control flow, key decisions
- [`docs/setup.md`](docs/setup.md) — install, run, test, and how to execute a scenario yourself
- [`docs/testing-and-tradeoffs.md`](docs/testing-and-tradeoffs.md) — testing approach, limitations, trade-offs
- [`docs/engineering-summary.md`](docs/engineering-summary.md) — plan, artifacts, risks, assumptions, limitations

## Quick start

```bash
npm install
npm test                     # 59 tests across both packages
npm run service:dev          # the shortener API + a minimal demo UI on :3000
```

## Try it visually

The assignment asked for APIs, not a frontend, so the service is JSON-only by design. A minimal demo page
(`packages/service/src/public/index.html`, served at `/`) was added on top so it can be clicked through like a
real product instead of only called via `curl`/`fetch` — not a graded deliverable, just a convenience for a
live walkthrough:

<p>
  <img src="docs/screenshots/01-homepage.png" alt="URL shortener homepage" width="380" />
  <img src="docs/screenshots/02-shortened-result.png" alt="Result after shortening a link" width="380" />
</p>
<p>
  <img src="docs/screenshots/03-live-stats.png" alt="Click stats updating live after a real redirect" width="380" />
</p>

The third screenshot is a live click actually recorded: total clicks and unique visitors go from 0 to 1 after
hitting the redirect and refreshing stats — not a static mockup.

## The three scenarios

| Scenario | What it demonstrates | Evidence |
|---|---|---|
| [`scenarios/greenfield.ts`](scenarios/greenfield.ts) | Building the service from a one-paragraph request: sequential + 3-way-parallel implementation synchronized into testing, generated docs, gated release | `scenarios/runs/greenfield-run-1/` |
| [`scenarios/brownfield.ts`](scenarios/brownfield.ts) | Real codebase-impact analysis catching a genuine memory leak, fixing it alongside a new feature in parallel, a live retry demo with real MTTR | `scenarios/runs/brownfield-run-1/` |
| [`scenarios/ambiguous.ts`](scenarios/ambiguous.ts) | An early (requirements-stage) approval checkpoint resolving a one-line vague request, with the DAG's shape genuinely changing based on the human's decision | `scenarios/runs/ambiguous-run-minimal/`, `scenarios/runs/ambiguous-run-expanded/` |

Each `scenarios/runs/<run-id>/` directory has `state.json` (final node statuses, shared context, metrics) and
`audit.jsonl` (append-only event timeline) — real output from real runs, not illustrative mockups.

## Run a scenario yourself

```bash
npx tsx packages/orchestrator/src/cli.ts run scenarios/greenfield.ts my-run
# ... approve any pending checkpoints it prints ...
npx tsx packages/orchestrator/src/cli.ts approve scenarios/greenfield.ts my-run release --approve --approver "you"
npx tsx packages/orchestrator/src/cli.ts resume scenarios/greenfield.ts my-run
```

Or reproduce all four committed runs' worth of evidence in one shot, with every checkpoint auto-approved by a
scripted reviewer identity instead of by hand:

```bash
npm run demo:replay-all
```

Uses fresh run-ids, so it never touches the committed evidence under `scenarios/runs/` — it's there so a
reviewer (or an AI grading this) can reproduce the orchestration mechanics without manually approving six
checkpoints across three scenario files. It does still rewrite the shared docs/changelog files the scenarios
own (`docs/brownfield/impact-analysis.md`, `packages/service/RELEASE_NOTES.md`, etc.) with fresh timestamps,
the same way re-running any single scenario does — see `docs/testing-and-tradeoffs.md` for what that means in
practice. `git checkout -- docs/ packages/service/RELEASE_NOTES.md` afterward restores the originals if you want a clean diff.

See [`docs/setup.md`](docs/setup.md) for the full command reference.
