# Public API cache policy

Only unauthenticated, cookieless, successful JSON GET responses are cached. Admin routes, errors and private requests bypass caching. Original payload timestamps and freshness are never rewritten.

| Endpoint family | TTL |
|---|---:|
| current | 30 s |
| alerts, advisories | 60 s |
| forecast | 300 s |
| history/statistics info, records | 600 s |
| statistics today/compare | 120 s |
| statistics closed daily | 3,600 s |
| daily summary current / closed | 120 / 3,600 s |
| history date / 24 h / multi-day | 3,600 / 120 / 600 s |

Keys normalize URL parameters and include Origin as an internal variant. `X-Meteo-Cache` reports `HIT`, `MISS`, `COALESCED` or `BYPASS`. Same-isolate misses coalesce; edge locations remain independent. Short live TTLs preserve freshness transitions, and no D1 query validates a hit.

On every current-observation cache hit, availability is recalculated from the original `observedAt`; a payload cannot remain `available` after crossing 30 minutes. Alert hits remove expired CAP entries and downgrade source availability after its 25-minute threshold or while cooldown is active. `private`, `no-store`, `Set-Cookie`, authenticated and failed responses bypass storage. Cache read/write failures are isolated from the public API.
