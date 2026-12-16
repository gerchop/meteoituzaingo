# EMA activation checklist

1. Manually confirm the effective Resend plan, daily/monthly allowance, verified sender/domain, recipient and absence of paid overages.
2. Read the production health/outbox state without changing it. Classify active versus obsolete historical events.
3. Confirm RC4 is active and healthy with the flag false.
4. Authorize a single configuration deployment setting `EMA_EMAIL_NOTIFICATIONS_ENABLED=true` and changing nothing else.
5. Observe natural cron execution, at most one cancellation and one delivery attempt per cycle, daily/monthly guards, D1 consumption and API health.
6. Disable the flag immediately if delivery volume, provider errors, D1 usage or meteorological services regress.

Historical events are never deleted. Obsolete events are cancelled one per cycle. Current-incident events remain eligible; a recovery older than 30 minutes is not sent.
