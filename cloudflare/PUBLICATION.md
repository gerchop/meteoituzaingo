# RC4-EMA controlled publication

Do not publish as part of the local-validation stage.

Future step 1: verify RC3-SMN is healthy, D1 migrations 0001-0018 are present, the EMA outbox is inspected read-only, the Resend Free plan is confirmed manually, and RC4 hashes/tests match this release. Upload/deploy RC4 with `EMA_EMAIL_NOTIFICATIONS_ENABLED=false`; preserve all four crons, bindings, secrets, observability, SMN and rollup flags.

Verify a natural capture, EMA FRESH/OK, incremental advance, SMN owner/fence, APIs, P1-C7 checkpoint, and that no email provider request occurs while disabled.

Future step 2 requires separate authorization and only changes the EMA flag to the exact string `true`. Observe one natural cycle; do not manufacture an incident or send a test email to production.
