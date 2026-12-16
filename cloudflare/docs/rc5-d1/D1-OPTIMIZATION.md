# D1 optimization

Query Insights (rolling 24 h, read-only, 2026-12-01) attributed the principal runtime reads as follows:

| Query | Calls | Rows read | Origin | Change |
|---|---:|---:|---|---|
| cursor with nullable `OR` | 146 | 2,038,849 | ten-minute incremental runner | two explicit query shapes |
| temperature minimum sort | 138 | 409,541 | daily summary/statistics | aggregate value plus exact timestamp lookup |
| temperature maximum sort | 123 | 324,904 | daily summary/statistics | aggregate value plus exact timestamp lookup |
| wind-gust sort | 113 | 127,413 | same public summaries | same aggregate/timestamp approach |

The observed window also contains administrative SMN diagnostics and quarantine planning, so it is not a normal-operation baseline. The original dashboard evidence was rounded and from another rolling window.

The cursor projection contains every field consumed by daily aggregation and record materialization. Lease, fence, revision, cursor and batch semantics remain unchanged. Extreme lookups preserve half-open time ranges and the oldest observation on ties.
