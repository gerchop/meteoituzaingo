# Stage 6.3 interfaces

Reuse sampled D1 instrumentation and Query Insights. Track per component: queries, known rows read/written, missing metadata, latency, cache status and errors. Local counters are observations, not exact billing enforcement.

Use account UTC-day metrics for preventive 2.5M, warning 3.5M and critical 4.5M thresholds. Preserve capture and safety information; defer only nonessential administrative/certification work through existing durable controls. Do not add one D1 write per query. Automatic suspension needs separate authorization and explicit recovery semantics.
