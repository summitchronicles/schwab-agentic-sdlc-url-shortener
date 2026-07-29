# Brownfield Requirement Spec: Rate-Limiter Fix + Bulk Shorten

## Raw request
> On-call reports the service's memory grows slowly over time in production. Separately, marketing wants to bulk-import a CSV of URLs and shorten them all in one API call.

## Normalized problem statement
(a) Bound the rate limiter's memory footprint by evicting expired per-IP windows instead of retaining them forever. (b) Add POST /api/shorten/batch accepting an array of URLs and returning a per-item success/error result, without becoming a new DoS surface itself.

## Ambiguities identified
- "grows slowly over time" is not a number — no memory ceiling or growth rate was given.
- No maximum batch size was specified for the bulk endpoint.
- Partial-failure behavior for the batch endpoint (all-or-nothing vs. per-item) was not specified.

## Assumptions made to proceed
- The leak is the rate limiter's `windows` Map, which is the only unbounded per-client structure in the service — confirmed in impact analysis below, not assumed blindly.
- Batch size is capped at 50 URLs per call: enough for a real bulk-import use case, small enough to bound worst-case request cost.
- Batch semantics are per-item (partial success): one malformed URL in a batch of 50 shouldn't fail the other 49. Response uses HTTP 207 Multi-Status.

## Explicitly out of scope
- Async/queued batch processing for very large imports
- A dedicated CSV upload endpoint (client parses CSV, sends JSON array)
