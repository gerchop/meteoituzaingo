# Performance baseline

| Observations | Approx. age | Cursor result | New index bytes (SQLite) |
|---:|---:|---|---:|
| 14,000 | current | SEARCH; aligned rows 0 | 573,440 |
| 52,560 | 1 year | SEARCH; aligned rows 0 | 2,142,208 |
| 105,120 | 2 years | SEARCH; aligned rows 0 | 4,304,896 |
| 157,680 | 3 years | SEARCH; aligned rows 0 | 6,463,488 |

At each scale, original and optimized extrema and oldest-tie timestamps were identical. Statistics equivalence was exercised at 30, 365, 730 and 1,095 days, including dirty and missing-evidence fallbacks.

These are SQLite plan, timing, returned-row and storage observations, not Cloudflare billed rows. Production success requires Query Insights and UTC-day account metrics after publication.
