# Scalability conclusions

- Normal incremental work is now a cursor range `SEARCH`; its plan does not grow linearly with history.
- No-new-data returns zero candidate rows using that range search.
- Backlog remains bounded by the existing batch size and durable cursor.
- Late inserts still use existing dirty/revision invalidation; no reset or reconstruction is introduced.
- Public extrema retain canonical fallbacks and exact ordering.
- The new index adds linear storage/write maintenance; local SQLite measured about 6.46 MB at three years.

The mechanics support a substantial reduction, but a production window mixed with administrative activity cannot establish a trustworthy 500,000-row/day projection.
