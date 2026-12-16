# Version control policy

- Develop new work in isolated directories outside the primary repository or in dedicated Git worktrees and branches.
- Commit one coherent functional unit at a time and inspect the staged diff before every commit.
- Run the relevant automated tests, syntax checks and reproducible Wrangler dry-run before publication.
- Never version secrets, browser profiles, local environment files, credentials or private operational evidence.
- Keep large evidence and generated artifacts in external preservation storage; version only small manifests and hashes.
- Record the correspondence between each published Git reference and its Cloudflare version, migrations and bundle hash.
- Maintain recovery source as an independent, identified and reproducible reference compatible with the deployed schema.
- Do not accumulate build outputs, temporary workspaces or unrelated experiments in the primary working tree.
- Review branch, staging, untracked files and remote synchronization before and after each publication.
