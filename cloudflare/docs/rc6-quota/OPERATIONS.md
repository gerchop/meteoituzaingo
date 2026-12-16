# Operations

1. Deploy only after release hashes and dry-run are verified.
2. Keep `D1_QUOTA_PROTECTION_MODE=observe` initially.
3. Compare transition logs and lower bounds with official Cloudflare Analytics for one full UTC day.
4. Confirm capture freshness, incremental cursor, EMA, APIs, SMN and Social.
5. Do not enable enforcement if official metrics are unavailable or attribution is unexplained.
6. Enabling `enforce` requires separate authorization and deployment.

Observation success does not mean the per-isolate meter equals official global usage.
