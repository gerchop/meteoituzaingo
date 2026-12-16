# Reversible CAP normalization

No production normalization was executed during ETAPA 4A.

Prerequisites: RC3 at 100%, legacy Worker demonstrably drained, free SMN lease,
healthy APIs/capture/EMA/P1-C7, current independent snapshot storage, and no
provider cooldown. Never classify a row as obsolete solely by age.

1. Run the read-only plan for a cutoff and at most 50 rows:
   `node scripts/smn-quarantine-cli.mjs --remote --before=<ISO_UTC> --limit=50`
2. Review every candidate. Preserve potentially active alerts, updates,
   cancellations and rows whose validity cannot be established. If coverage is
   unverified, public output must remain `stale`/unverified.
3. Create and independently verify the JSON snapshot before mutation. It holds
   complete selected rows, database identity, batch UUID, cutoff and timestamp,
   but no credentials.
4. With separate authorization, quarantine one batch only:
   `node scripts/smn-quarantine-cli.mjs --apply --remote --old-worker-drained --authorized-db=7cec06bd-da5d-4f6d-b04a-10df0e995579 --snapshot=<ABSOLUTE_PATH_OUTSIDE_GIT> --before=<ISO_UTC> --limit=50`.
   The tool acquires the owner/fence lease and atomically inserts reversible
   markers. Original `smn_cap_items` and CAP references are retained.
5. Verify selected/quarantined counts, free lease, recent alerts, API source
   status, queue distribution and absence of partial mutation. Stop on mismatch.
6. Let ordinary RC3 ingestion prioritize recent rows and reconsider eligible
   quarantined rows. Never run concurrent batches.
7. To reverse a batch, use its verified snapshot:
   `node scripts/smn-quarantine-cli.mjs --revert --remote --old-worker-drained --authorized-db=7cec06bd-da5d-4f6d-b04a-10df0e995579 --snapshot=<ABSOLUTE_PATH_OUTSIDE_GIT>`.
   Only matching markers are released under owner/fence. Verify exact count.

The current 1,661 pending/retry rows are not automatically eligible: their CAP
validity is unknown. Initial work should be ordinary bounded RC3 draining; only
persistently blocking rows may enter the reversible operator procedure.
