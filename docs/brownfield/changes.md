# Brownfield Change: Bulk Shorten + Rate-Limiter Fix

## POST /api/shorten/batch
Body: `{ "urls": string[] }` (max 50 items)
Response `207`: `{ "results": [{ url, code?, shortUrl?, error? }] }` — per-item, not all-or-nothing.
Response `400`: empty array or over the 50-item cap.

## Fixed: rate limiter memory growth
`infra/rateLimiter.ts` now evicts expired per-IP windows every 500 requests instead of retaining them for the life of the process. See docs/brownfield/impact-analysis.md for the original finding.
