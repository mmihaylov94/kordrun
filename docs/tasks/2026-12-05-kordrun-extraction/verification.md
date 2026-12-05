# Verification

2026-12-05, direct Codex extraction review. Windows, Node 26.13.1, npm 11.20.0.

- `npm run check`: 230 tests, 228 passed, 0 failed, 2 skipped; 193141 ms. Definition validation passed. The two inherited Windows skips concern Unix executable-mode bits and unavailable file-symlink creation; hosted Linux coverage is pending.
- The first extraction run exposed one missed fixture location (`.claude/settings.json`): 39 tests failed for that missing file. The fixture now reads the inactive template location; the full rerun above passed. Runtime collector behavior was not changed.
- The package test packed and installed the archive offline into a temporary directory with spaces, with lifecycle scripts disabled and an unreachable registry configured. It verified the package is private, source/templates/schema/scripts are present, audits/local state are absent, and the installed report help command runs. No real collector settings or services changed; the inherited suite's isolation assertion passed.
- `npm run pack:local`: built `dist/kordrun-0.1.0-dev.0.tgz`, 50 files, about 226 kB. No registry publication.
- JSON Schema metaschema and both inactive examples validated with Draft 2020-12.
- All imported files match the extraction manifest hashes. Source changes are limited to the validator's separate definition root, three fixture copy paths, documentation links/status and the selected config filename. Runtime launcher, audit and collector code is preserved.
- Relative documentation link check passed. Manual scoped review covered private packaging, no install hooks, source provenance and PR triggers. This was not an independent-agent review.

Hosted Node 22 Linux/Windows checks and GitHub merge protection are pending. Their current-head results will be recorded on GitHub and in a later closeout, not inferred from these local checks. The config loader, plugin activation, service migration and a generalized `kordrun` command remain unimplemented.

Follow-up: private repository creation succeeded; main protection was rejected by the GitHub account plan. See [setup result](setup-result.md). The final package-only check and archive are regenerated after adding these notes; exact final-head hosted results are recorded in GitHub Actions.
