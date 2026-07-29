# Greenfield Requirement Spec: URL Shortener

## Raw request
> Build a URL shortener service from scratch with core APIs, analytics, and reliability features.

## Normalized problem statement
Provide an HTTP API that (1) creates a short code for a long URL, optionally with a caller-supplied alias and expiry, (2) redirects a short code to its long URL, (3) reports usage analytics per code, and (4) does all of this with input validation, rate limiting, and safe error handling suitable for a public-facing prototype.

## Ambiguities identified
- "core APIs" does not enumerate an exact endpoint list.
- "analytics" does not specify depth (aggregate counts vs. time-series vs. referrer/geo breakdowns).
- "reliability features" does not specify which of rate limiting, retries, persistence, or HA are in scope.
- No persistence backend is named (in-memory vs. a real database).

## Assumptions made to proceed
- Core APIs = create-short-URL, redirect, per-code analytics, health check.
- Analytics = total hit count + last-accessed timestamp; time-series/geo breakdowns are out of scope for v1.
- Reliability = input validation, collision-safe code generation, per-IP rate limiting, link expiry, structured error responses.
- Storage is in-memory behind an interface for this prototype; swapping in Postgres/Redis is a follow-up (see docs/testing-and-tradeoffs.md).
- Custom aliases are added as a reasonable extension of "core APIs" even though not explicitly requested.

## Explicitly out of scope
- Authentication/authorization
- Multi-region deployment
- Admin/moderation UI
- Click geo/referrer analytics
