# Ambiguous Requirement Spec: "Make the analytics better"

## Raw request
> Make the analytics better.

## Normalized problem statement
Add unique-visitor tracking to per-code analytics via hashed-IP dedup. Additionally, add a CSV export endpoint for a single code's analytics.

## Ambiguities identified
- "better" does not say which dimension: more metrics, a UI, exports, or real-time updates were all plausible readings.
- No decision authority was given up front on how large a change to make from one vague sentence.

## Assumptions made to proceed
- Unique-visitor counting (option A) is in scope regardless of the decision below — it's the smallest change that clearly satisfies "better" without over-committing.
- CSV export (option B) is scoped as an explicit opt-in, not a default, because it's a larger surface area than the raw request justifies on its own.
- "Unique visitor" = distinct hashed client IP per code; this is an approximation, not a durable identity system, and is documented as such.

## Explicitly out of scope
- A UI/dashboard
- Real-time/streaming analytics
- Referrer or geographic breakdowns

## Scope decision
**expanded** (explicit reviewer decision)
