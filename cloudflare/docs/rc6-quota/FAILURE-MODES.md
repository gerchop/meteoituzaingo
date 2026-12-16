# Failure modes

- Missing, stale or partial metrics: `UNKNOWN`; it never means confirmed exhaustion and does not create an indefinite global suspension. Existing component budgets still apply.
- Isolate restart or multi-isolate traffic: runtime counter is incomplete and labelled a lower bound.
- Logger/observer failure: isolated; the underlying D1 operation continues.
- Cache failure: the existing handler executes normally.
- D1 quota error: propagated to the existing handler; RC6 adds no retry.
- Actual platform exhaustion: Cloudflare may reject essential work. RC6 reduces risk but cannot override platform limits.
- False positive: expensive resumable work is deferred; public essentials and capture stay enabled.
- False negative: official Analytics remains necessary because per-isolate estimates are not global.
