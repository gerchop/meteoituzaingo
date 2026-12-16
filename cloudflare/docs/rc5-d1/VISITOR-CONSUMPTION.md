# Visitor consumption model

A deterministic ten-minute home-plus-history visit produces 20 Worker requests: 13 home and 7 history. Scroll produces zero requests. Home refreshes current every five minutes, summary every ten minutes and alerts/advisories every five minutes. History fetches on entry, not scroll.

| Visitors | Cold D1 requests | One warm edge | Ten simulated edges |
|---:|---:|---:|---:|
| 1 | 20 | 19 | 19 |
| 10 | 200 | 190 | 190 |
| 100 | 2,000 | 1,900 | 1,900 |
| 500 | 10,000 | 4,132 | 9,500 |
| 1,000 | 20,000 | 5,686 | 19,000 |

This is a request/cache model, not a billed-row forecast. Geography, arrival timing and endpoint mix matter. No frontend files are published in RC5.
