# Budget policy

Daily reference: 5,000,000 rows read and 100,000 rows written. Read thresholds are 2.5M/3.5M/4.5M; write thresholds are 50k/70k/90k.

Priority order: capture; incremental/EMA; SMN; essential public APIs; cached history; Social; full reports and certification. In observation mode everything remains allowed. In future enforcement mode Social and expensive work may be deferred only at `WARNING` or `CRITICAL`; `UNKNOWN` alone never proves exhaustion. Cloudflare may still reject operations at the platform limit, so this cannot guarantee capture after actual exhaustion.

`rowsRead`/`rowsWritten` from D1 metadata are exact only for the reporting statement. Missing metadata is never converted to zero. `reportedRows*` is a lower bound. Cloudflare account Analytics is a separate official measurement.
