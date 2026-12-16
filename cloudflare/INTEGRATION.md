# RC4-EMA integration

RC4-EMA is based on the verified RC3-SMN release. Its only runtime extension is the guarded EMA email outbox worker executed after capture, EMA health monitoring, incremental rollups, and the existing capture-chain certification gate.

`EMA_EMAIL_NOTIFICATIONS_ENABLED` must equal the exact string `true`; absent, boolean, uppercase, and all other values disable outbox reads and provider calls. The release configuration sets it to `false`.

Each eligible cron cancels at most one obsolete event and claims at most one current event. Claims use the existing durable lease column, atomic daily/monthly budget guards, and lease equality on terminal persistence. Resend receives the durable outbox idempotency key.

Policy: stale after 30 minutes; one initial event; one reminder at three hours (the unique incident/type key suppresses later duplicates); one recovery event only after a newer fresh observation. Retry delays are 10, 30, 60, 180 minutes, then six hours.

The effective guards allow at most 20 claimed/sent notifications per ART day and 300 per ART month. These are application limits, not statements about the private Resend subscription.

The monitor is not independent: it cannot notify if Worker cron execution, Cloudflare, D1, or account access is unavailable.
