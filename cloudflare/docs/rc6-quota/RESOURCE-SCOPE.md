# Free-resource scope

RC6 directly instruments and classifies D1 rows read and written. It does not claim global control over every Cloudflare or provider quota.

- Workers requests: reduced indirectly through the existing cache; measured separately by Workers Analytics.
- CPU: proxy overhead is measured only in Node.js and is not a production CPU certification.
- D1/Worker subrequests: RC6 adds no query or external subrequest; platform per-invocation limits still apply.
- Observability: unchanged; transition-only quota logs supplement the existing 1% D1 sample.
- Weather.com, Meteored and SMN: existing cadence, cooldown and recovery controls are preserved; RC6 adds no provider request.
- Resend: unchanged and EMA email remains disabled in the release configuration.

No paid service, additional infrastructure or plan change is introduced.
