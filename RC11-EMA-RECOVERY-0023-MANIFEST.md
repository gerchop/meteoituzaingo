# RC11-EMA Recovery 0023

- Generated: 2026-12-14T10:01:11-03:00
- Base: production source snapshot for `32b93d8f-d0ee-461a-a2d4-dcfa89ba020b`
- Base directory: `.codex-work/rc11-cap-terminal`
- Purpose: rollback-compatible Worker after migration 0023
- Public/API changes from the base: none
- Production operations performed: none

## Compatibility additions

| File | SHA-256 |
|---|---|
| `cloudflare/migrations/0023_simplify_smn_v2_operational_processing.sql` | `39BD68FF270D5BF47CDA4E6214F0984C324119E199A6F62E702504DA2F2BFEF2` |
| `cloudflare/src/smn-v2.js` | `AC93B2A71D024CEB2A4F5A15288ECD423606838E8C745793682F95D98608305A` |
| `cloudflare/src/smn-v2-d1-store.js` | `1A6FB6BCB942D0667D99D542906E2917A5D267B77D709DF23D61C06E71F5270F` |
| `cloudflare/src/smn-v2-ingestion.js` | `BAA64DC4B817226A76F496A6FC54D4BE4FF32D1973AAD51E1CE3AC51BED8A34E` |

## Bundle

- Wrangler 4.129.0 dry-run: PASS (non-fatal log-file permission warning only).
- Upload: 379.47 KiB; gzip 87.27 KiB.
- `cloudflare/.dry-run-final/index.js`: 388574 bytes.
- Bundle SHA-256: `614DB8F35979D3661CD235523A915277EABFE9FF395532A177933F07160C7D32`.

## Validation

- Complete base project suite: PASS.
- Recovery-specific SMN V2, operational-policy, migration, ingestion and Miniflare tests: PASS.
- Syntax checks and diff whitespace check: PASS.
- Operational discards, two-attempt ceiling, `next_retry_at`, cooldown, quarantine, lease and fence: protected.
- Existing endpoints and meteorological services: regression suite PASS.
