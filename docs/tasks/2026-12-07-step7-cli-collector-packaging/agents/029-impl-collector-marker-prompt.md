# D029: W-impl-collector (resume), `marker-not-file` exit contract

Your n1 change in D026 reports `marker-not-file` as code 6 with outcome `restore-failed`, while its message says
"nothing was changed". The exit contract is:
- 1: refused, nothing changed.
- 6: restore failed, with `kordrun recover` as the next step.

Decision 007 asks for a refusal before any change.

## Required behavior

- **The `kordrun` CLI.** `update`, `rollback`, `init`, `recover` and `check` refuse a marker path that is not a regular
  file in their read-only preflight, before the plugin, the release or the collector changes. The refusal uses exit 1,
  reason `marker-not-file`, nothing changed, and the manual step as `next`. `status` and `doctor` report it as a refusal
  or warning without changing anything.
- **collector.mjs used directly.** `restoreInterruptedSwitch` and `installCollector` return a refusal: code 1, outcome
  `refused`, reason `marker-not-file`, nothing changed. They must not return `restore-failed` or code 6.

W-tests already expects exit 1 before any change for an update that starts with a folder at the marker path.

## Rules

- Ownership as in D026.
- The S2 Windows check is still running, so run only light tests: tools/workflow/collector.test.mjs and a
  `--test-name-pattern` selection.
- Do not commit. Never kill processes by image name. Use very few turns.

Return:
- The change (file:function).
- The test command and its counts.
