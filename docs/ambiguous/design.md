# ADR-002: Unique-Visitor Tracking + CSV Export

## Status
Accepted (scope: expanded)

## Decisions
1. **Visitor identity is a hash of the client IP, not the raw IP.** Rationale: avoids storing raw client IPs in memory; explicitly documented as dedup-only, not a privacy/anonymization guarantee.
2. **Per-code visitor-hash tracking is capped (10,000 distinct hashes).** Rationale: an extremely popular link should not be able to grow one code's memory footprint without bound; hits still count past the cap, only the unique-visitor dedup set stops growing.
3. **CSV export is a separate route, not a query param on the JSON endpoint.** Rationale: different content type and caching/download semantics deserve their own route rather than branching one handler on Accept headers.
