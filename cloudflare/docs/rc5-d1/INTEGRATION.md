# RC5-D1 integration

RC5-D1 is an additive overlay on the approved RC4-EMA release. It changes only D1 query shapes, public GET response caching, tests, migration 0019 and this documentation. EMA email delivery remains disabled by default. No frontend asset belongs to this release.

- `weather-rollups.js`: split initial and cursor backfill reads; explicit projection.
- `index.js`: derive extrema values with aggregates and fetch only the oldest timestamp tied to each exact value.
- `public-api-cache.js`: free Cache API for unauthenticated successful public GETs, with per-isolate request coalescing.
- `0019_add_temperature_extreme_index.sql`: additive `(temperature, observed_at)` index.

P1-C7 checkpoints, certification, SMN/CAP, Social, capture cadence, cron expressions, API JSON contracts and EMA behavior are unchanged.
