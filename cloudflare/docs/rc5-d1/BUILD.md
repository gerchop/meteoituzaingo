# RC5-D1 build

Assemble outside the repository from the exact RC4-EMA directory, then overlay only manifest-listed RC5 files. Run complete suites and Wrangler dry-run from the isolated release. Exclude `node_modules`, local D1 state, caches, backups, CAP snapshots, secrets and pending frontend assets.

The manifest records RC4 base hashes, overlay hashes, test commands, bundle hash and the absence of deploys, remote migrations/SQL, emails and provider requests.
