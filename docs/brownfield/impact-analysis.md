# Brownfield Impact Analysis

## Modules read to produce this report
- `packages/service/src/infra/rateLimiter.ts` (39 lines)
- `packages/service/src/app.ts` (39 lines, route registration point)

## Finding: confirmed memory leak
Static read of `rateLimiter.ts` shows the per-IP `windows` Map has entries added on every new client IP and **has no** eviction path. Every distinct IP the process ever sees stays in memory for the process lifetime — this matches the on-call report.

## Data flow
Client -> Express (`app.ts`) -> `rateLimiter` middleware (reads/writes `windows` Map) -> route handlers (`shorten`/`redirect`/`analytics`, and the new `batchShorten`) -> `UrlStore`.

## Impacted modules for this change
- `infra/rateLimiter.ts` — add bounded eviction (bug fix)
- `routes/batchShorten.ts` — new file (feature)
- `app.ts` — mount the new router (integration point)
- `domain/validation.ts` — reused as-is for per-item URL validation, no changes needed

## Risk called out for the release gate
A bulk endpoint without its own size cap would let one request force the server to generate N codes in a single event-loop turn — a self-inflicted DoS. The implementation stage must enforce a hard cap, and the release gate re-checks for it (see policy checks on the `release` node).
