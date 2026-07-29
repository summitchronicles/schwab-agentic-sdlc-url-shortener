# Ambiguous Change: Analytics Improvements

Resolved from the raw request "Make the analytics better." — see docs/ambiguous/requirement-spec.md for the ambiguity analysis and docs/ambiguous/design.md for the design decisions.

## Built this run
- Unique-visitor counts, added to `GET /api/analytics/:code` as `uniqueVisitors`.
- `GET /api/analytics/:code/export.csv` — CSV export of a code's analytics (expanded scope was approved).
