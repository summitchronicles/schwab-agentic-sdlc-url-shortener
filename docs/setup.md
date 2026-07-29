# Setup Instructions

## Prerequisites

- Node.js >= 18 (developed and verified on Node 24)
- npm >= 10 (this repo uses npm workspaces)

## Install

From the repo root:

```bash
npm install
```

This installs dependencies for both workspace packages (`packages/orchestrator`, `packages/service`) in one pass.

## Run the URL shortener service

```bash
npm run service:dev
```

Starts the API on `http://localhost:3000` (override with `PORT`/`BASE_URL` env vars). Try it via the API directly:

```bash
curl -X POST http://localhost:3000/api/shorten -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/some/long/path"}'

curl -i http://localhost:3000/<code-from-above>

curl http://localhost:3000/api/analytics/<code-from-above>
```

Or open `http://localhost:3000/` in a browser for a minimal demo page (`packages/service/src/public/index.html`)
— paste a URL, get a short link, watch click stats update live. This isn't a graded deliverable (the assignment
asked for APIs, not a frontend); it's served via a plain `express.static` mount ahead of the API routes, purely
so the service can be demoed by clicking instead of only via `curl`. See `docs/screenshots/` or the README for
what it looks like.

## Run the test suites

```bash
npm test
```

Runs both packages' Vitest suites (`packages/orchestrator`: 12 tests covering the engine's DAG/gate/policy/
retry/approval/re-planning mechanics; `packages/service`: 47 tests covering validation, storage, and every
HTTP endpoint, including the ones added by the brownfield and ambiguous scenarios).

Run a single package's suite: `npm run service:test`, or `cd packages/orchestrator && npx vitest run`.

## Run a scenario through the orchestrator

All orchestrator commands are run from the repo root (paths are resolved from there):

```bash
# Start (or continue) a run
npx tsx packages/orchestrator/src/cli.ts run scenarios/greenfield.ts <run-id>

# Check status of an existing run
npx tsx packages/orchestrator/src/cli.ts status <run-id>

# Approve or reject a pending checkpoint (see the run's printed "Pending approvals" section for the exact node id)
npx tsx packages/orchestrator/src/cli.ts approve scenarios/greenfield.ts <run-id> <node-id> \
  --approve --approver "Your Name" --comment "why"

# Resume after resolving an approval
npx tsx packages/orchestrator/src/cli.ts resume scenarios/greenfield.ts <run-id>
```

Or via the npm script wrapper (note the extra `--` npm needs to forward args):

```bash
npm run orchestrator -- run scenarios/greenfield.ts my-run-id
```

The three scenario files are `scenarios/greenfield.ts`, `scenarios/brownfield.ts`, and `scenarios/ambiguous.ts`.
Re-running any of them is safe — their `run()` functions overwrite the files they own with the same content, so
repeated runs are idempotent on the source tree; only the audit trail under `scenarios/runs/<run-id>/` is new
per run-id.

## Inspecting a run's evidence

Every run leaves two files under `scenarios/runs/<run-id>/`:

- `state.json` — current node statuses, full shared context (artifacts/decisions/approvals), computed metrics
- `audit.jsonl` — append-only, one JSON event per line, the full timeline of gates/policy checks/attempts/
  approvals/outcomes

Four runs are committed as evidence: `greenfield-run-1`, `brownfield-run-1`, `ambiguous-run-minimal`, and
`ambiguous-run-expanded` (plus their approval trail). See `docs/engineering-summary.md` for what each one
demonstrates.

## Project layout

```
packages/
  orchestrator/   the SDLC orchestration engine (domain-agnostic)
  service/        the URL shortener API (Express + TypeScript)
scenarios/
  greenfield.ts   build the shortener from scratch
  brownfield.ts   fix a real bug + add a real feature to the shipped service
  ambiguous.ts    resolve an underspecified request via an early approval gate
  runs/           committed evidence: state + audit log per run
docs/             this file, plus everything the scenarios generated
```
