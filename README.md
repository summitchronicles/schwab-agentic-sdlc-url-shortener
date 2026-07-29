# Agentic SDLC Orchestration — URL Shortener

A domain-agnostic agentic orchestration engine (`packages/orchestrator`) that actually drove the build,
patching, testing, documentation, and release of a real URL shortener service (`packages/service`) across
three scenarios: greenfield, brownfield, and an ambiguous request.

**Start here:**

- [`docs/architecture.md`](docs/architecture.md) — components, orchestration model, control flow, key decisions
- [`docs/setup.md`](docs/setup.md) — install, run, test, and how to execute a scenario yourself
- [`docs/testing-and-tradeoffs.md`](docs/testing-and-tradeoffs.md) — testing approach, limitations, trade-offs
- [`docs/engineering-summary.md`](docs/engineering-summary.md) — plan, artifacts, risks, assumptions, limitations

## Quick start

```bash
npm install
npm test                     # 59 tests across both packages
npm run service:dev          # the shortener API on :3000
```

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

See [`docs/setup.md`](docs/setup.md) for the full command reference.
