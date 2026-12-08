<!-- Coordinator note: W-docs (runtime a38c85bac72a702b0) result for D023, extracted from the subagent transcript (final assistant text), as returned. -->

The step 7 docs patch is applied to all nine files. I made no commits and did not run any tests, so every "(fixture-tested)" status rests on your S2 `npm run check`.

**Files changed**
- `docs/USER_WORKFLOWS.md`: replaced the "automatic upgrade/rollback are not provided" sentences and added a "Packaged command line" section. It covers the following:
  - Build and the trust anchor, including `--release-hash`.
  - First install, daily commands, `check` → `npm install -g` → `update`, rollback and recover.
  - Exit codes, the isolated-trial blocks in PowerShell and POSIX forms, the real-account refusals, and Linux limits.
  - The repair round 1 behavior (`init` exit 4, the `check` flags, the restore wait, `collector-location-overlap`, `report` without `--data-dir`, path redaction, health probes).
  - The "Not enforced" bullet now excludes the packaged command line.
- `docs/AGENT_AUDIT.md`: the F-05 identity text now includes m9. `status` and `rollback` recompute the identity with the current algorithm, and a `1.0.0+` install gets `app_changed: null` plus a "predates F-05; not checked" note. It also has a new "Packaged collector update and restore" subsection, including `version-mismatch` and the limits.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: updated the header and "Next: step 8", reworded the step 6 "Not delivered" sentence, and added a step 7 progress paragraph plus a 17-row checklist. The F-05 row now has a status.
- `docs/CONFIG_LOADER.md`: line 120 now says resume appends only for a changed project file, shared defaults hash or task overrides, and that the label is informational. Line 40 is untouched.
- `docs/workflow-config/VALIDATION_CASES.md`: updated L-06 and the deviations note. HR-02 now fails on a shared defaults file change, not on a version bump.
- `tests/fixtures/README.md`: updated the historical-resume paragraph the same way.
- `README.md`, `AGENTS.md`, `CLAUDE.md`: step 7 status, and the not-delivered list (steps 8, 9, 10, 11-13, no npm publication). AGENTS.md and CLAUDE.md carry the same wording.

**Commands checked against `ACCEPTS`**
- **`check`** accepts `sha256`, `release-hash`, `home`, `config-home`, `install-dir`, `data-dir`, `port`, `task-name` and `no-collector`. The docs use `--release-hash`, `--sha256` and the `init` location flags.
- **`verify`** accepts `release-hash`, `tarball` and `sha256`. The docs use `verify --release-hash` and `verify --tarball … --sha256 … --release-hash …`.
- **`init`** is documented with `--tarball`, `--telemetry`, `--task-name`, `--port`, `--no-collector`, `--home`, `--config-home`, `--install-dir`, `--data-dir`, `--settings` and `--wait-seconds`. All are accepted.
- **`update --tarball`** and **`rollback [--to]`** are accepted.
- **`project … [--data-dir]`** is accepted.
- **`report <task-dir>`** is documented with no flags, matching `report: ['home']`.
- **`service start|stop|status`**, **`telemetry setup|revert|status [--settings]`**, **`recover`**, **`remove`**, **`status`** and **`doctor`** are accepted.
- **`kordrun check <tgz> --release-hash <hash>`** appears before `npm install -g --offline <tgz>`, as asked. The first-install block uses `verify` after the install because no `kordrun` exists yet.

**Left pending**
- Every live row is `pending: acceptance run` (rows 3, 13, 14, 15, and the live part of row 5).
- Row 16 (docs review) and row 17 (hosted CI) are pending.
- **Code checks:** the final probe after the health-wait deadline is in `collector.mjs`. I could not find the `status` retry of a missed probe (D021) in the code. The docs state it per your brief, so please verify it.
- **Guard and recovery wording:** whether the trial's temporary folders pass the guard is stated as unchecked. The `version-mismatch` recovery path is stated only as `remove` then `init`.
- **Check under the guard:** the docs mention the `check-partial` warning.
- **Not edited:** the step 5 "Not delivered" paragraph in the roadmap is historical, so I left it.
