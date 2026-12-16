# Integration

`quota-protection.js` owns classification, hysteresis, UTC reset, priority decisions and the in-memory meter. `d1-metrics.js` forwards existing statement metadata without adding SQL. `index.js` attaches the observer to capture, EMA, incremental, API, certification and SMN operations.

Independent and extraordinary certification have an enforcement gate. Configured `observe` mode makes it transparent. Public cache keys retain only parameters consumed by each endpoint, preventing irrelevant query strings from fragmenting cache entries without changing endpoint semantics.

Social shares the same future enforcement gate and is deferable only under accredited `WARNING` or `CRITICAL` pressure. Its cron and existing idempotent daily persistence are unchanged. `UNKNOWN` remains permissive at the global gate while bounded component controls continue to apply.

No ADMIN token or Analytics credential is read. No migration is required.
