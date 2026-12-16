# RC6 quota protection

RC6 introduces a local, zero-write quota observer. `D1_QUOTA_PROTECTION_MODE=observe` is the safe default: it records state transitions but cannot defer work. A later, separately authorized change to `enforce` may defer expensive certification, reporting and Social. Capture, incremental rollups, EMA and SMN are always reserved.

States are `NORMAL`, `PREVENTIVE` (2.5M reads/50k writes), `WARNING` (3.5M/70k), `CRITICAL` (4.5M/90k) and `UNKNOWN`. The worst dimension wins. Release margins of 250k reads and 5k writes prevent oscillation. Metrics older than 20 minutes, absent metadata, or partial metadata produce `UNKNOWN`.

The runtime meter resets at UTC midnight. EMA time windows remain ART and are unchanged. Runtime totals are per isolate and therefore are estimates/lower bounds, never official account totals. Official Cloudflare Analytics remains the authority for account-wide enforcement decisions.

No credential, token, IP address, raw request, or secret is persisted. There is no D1 write per query and no new schema.

`UNKNOWN` means insufficient evidence, not confirmed exhaustion. It does not indefinitely suspend work; existing per-execution budgets remain the conservative guard until sufficiently recent global evidence is available.
