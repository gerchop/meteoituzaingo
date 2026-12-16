# RC12-ECO05 certified statistics

- Base: `67d54f3c3e2bfe53466ba654cb1729c0f4dea6b2`.
- Product/frontend: `1.19.0` unchanged.
- Backend candidate: `1.19.1`, release `RC12-ECO05`.
- Schema compatibility: migrations `0001-0023`; no migration is added.
- Scope: exact statistics from valid certified daily aggregates, with bounded canonical fallback for partial, dirty, missing or invalid evidence.
- Telemetry: one `[d1-meter]` event per real statistics execution distinguishes `rollup`, `mixed` and `canonical`; cache hits do not execute D1 or emit this event. Full statistics sampling is temporary for ECO-06 and must be reviewed afterward. Incomplete D1 metadata is explicitly `partial` or `unknown`.

## Safety

The canonical implementation remains the final fallback. Public routes, response shapes, cache TTLs and cache keys are unchanged. Weighted averages use sums and counts. Extrema keep their original timestamps and earliest-timestamp tie-breaking.

## Later deployment

1. Confirm clean candidate, schema 0023, active production version and recovery availability.
2. Run focal tests, backend suite, syntax checks and Wrangler dry-run.
3. Deploy one candidate version without migrations or configuration changes.
4. Check public APIs, capture, incremental rollups, EMA, Meteored and SMN.
5. Observe natural cron cycles and sampled statistics modes.
6. Compare one complete UTC day of official D1 and CPU metrics with an equivalent day excluding extraordinary audits.

## Rollback

The first rollback target is production Worker `56f55e7b-5a00-4309-8f91-5471660d6af4`. No schema rollback is needed. Recovery `b093a335-ffdc-4f00-ab4c-d3b449474aa8` remains independent and untouched.

## Production record

RC12-ECO05 was deployed at `2026-12-16T18:01:47.285Z` as Worker version `b3d5403d-fecc-4293-92b4-6ef753c27887`. Immediate statistics telemetry reported exact rollup mode with zero writes. Capture, incremental processing, EMA and public APIs remained operational. SMN retained a pre-existing provider cooldown/HTTP 429; it was not introduced by this release.
