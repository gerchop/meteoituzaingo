# Recovery

Primary recovery is a Worker rollback to verified RC5-D1. RC6 has no migration, so no schema reversal is needed. Cache entries are disposable and the in-memory meter disappears with the isolate.

If only enforcement causes trouble, deploy `D1_QUOTA_PROTECTION_MODE=observe`. Never alter observations, cursors, leases, evidence, secrets or crons as part of quota rollback.
