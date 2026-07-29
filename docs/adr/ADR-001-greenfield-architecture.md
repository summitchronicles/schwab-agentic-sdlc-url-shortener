# ADR-001: Greenfield URL Shortener Architecture

## Status
Accepted

## Decisions
1. **Storage is behind a `UrlStore` interface**, with an in-memory implementation for the prototype. Rationale: keeps the swap to Postgres/Redis a single-class change with no route/domain churn.
2. **Short codes are cryptographically random (7-char base62)**, not sequential/incrementing. Rationale: a sequential ID scheme lets anyone enumerate every URL ever shortened by walking the counter.
3. **Only http/https schemes are accepted** for the long URL. Rationale: without this, the redirect endpoint is a stored open-redirect/XSS vector via javascript:/data: URIs.
4. **Rate limiting is a fixed-window per-IP in-process limiter.** Rationale: adequate for a single-instance prototype; documented as needing a shared store once horizontally scaled.
5. **Async route handlers are wrapped to forward rejections to error middleware.** Rationale: Express 4 does not do this automatically; an unwrapped throw inside an async handler hangs the request.
