# RC4-EMA recovery

First response: set `EMA_EMAIL_NOTIFICATIONS_ENABLED=false` through an authorized configuration deployment. This stops outbox reads and provider calls while preserving capture, EMA state updates, incremental rollups, SMN, Social, P1-C7 and APIs.

If runtime rollback is required, deploy the verified RC3-SMN version/release. RC3 does not run the EMA outbox sender, but remains compatible with migrations 0001-0018 and the durable EMA tables. Do not delete outbox rows or revert migrations.

A timeout after provider acceptance has a residual duplicate window. Retrying uses the same Resend idempotency key, reducing but not proving exactly-once delivery. A stale owner cannot persist after another owner has reclaimed the row because terminal writes require the exact lease value.
