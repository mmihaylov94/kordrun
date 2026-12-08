<!-- Coordinator note: W-docs (runtime a38c85bac72a702b0) result for D028, extracted from the subagent transcript (final assistant text), as returned. -->

All the repair round 2 fixes are applied to the uncommitted docs. I made no commits, and the live checklist rows are still `pending: acceptance run`. I only checked the wording against the dispositions, not against the repaired code or tests.

Files changed:
- `docs/USER_WORKFLOWS.md`
  - **D1:** an install folder inside the Kordrun home is allowed (the default layout). `init` refuses one that equals or contains the home, or its `installation.json`, `kordrun.lock` or `releases/`. It also refuses one that overlaps the data or Claude directory in either direction.
  - **D2:** the Linux exit 7 list now reads "`init` and `check` without `--no-collector` and `kordrun service`".
  - **D3:** `--ignore-scripts` is on the first-install and update `npm install -g` lines, and on the rollback restore command.
  - **D6:** the text now says "Restores wait up to 30 seconds, whatever `--wait-seconds` says", and the 120-second cap is dropped.
  - **n4:** `check` binds the plugin sources through `release_hash` and does not compare a prebuilt plugin. `init` and `update` rebuild the plugin from those sources and refuse a mismatch before any managed change.
- `docs/AGENT_AUDIT.md`
  - **D5:** exit 5 is restored and healthy, exit 6 is restore failed (`kordrun recover`), and `init` exits 4 with outcome `installed` when only the collector part failed. It exits 1 only when nothing changed.
  - **D1:** the same overlap rule as above.
  - **D6:** "Restores wait up to 30 seconds."
- `README.md`
  - **D4:** the two `kordrun-0.1.0-dev.0.tgz` names are now `kordrun-<version>.tgz`.
  - **D3:** `--ignore-scripts` is added to the release `npm install -g` line.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: checklist row 13 now says `npm install -g --offline --ignore-scripts`.

The command that `rollback` and a failed `update` print (`cliInstallCommand` in `lifecycle.mjs`) does not include `--ignore-scripts`. I added a docs note telling readers to add it themselves. Say if you would rather change the code.
