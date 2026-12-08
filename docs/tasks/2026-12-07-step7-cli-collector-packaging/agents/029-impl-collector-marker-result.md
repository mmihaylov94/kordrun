<!-- Coordinator note: W-impl-collector (runtime a0cf44189ed0267df) result for D029, extracted from the subagent transcript (final assistant text), as returned. -->

`marker-not-file` is now a plain refusal: exit 1, nothing changed, and the manual step in `next`. The light tests pass: the W-tests marker test (1 of 1) and `collector.test.mjs` (136 of 136). Nothing is committed.

## Changes
- **`tools/workflow/collector.mjs`**
  - `restoreInterruptedSwitch` returns `code: 1`, outcome `refused`, reason `marker-not-file` for a marker path that is not a regular file. It no longer returns 6 or `restore-failed`.
  - `installCollector` passes that refusal through as code 1, outcome `refused`, before anything changes.
  - New exports:
    - `switchMarkerNotFile(installDir)`: a read-only check.
    - `MARKER_NOT_FILE_STEP`: the manual step. Remove the folder or link at `install.previous.json` by hand, check that `app/` and `install.json` name the same version, then run the command again.
  - `status` reports a new `marker_not_file` field with a note, and sets `interrupted_switch` to false in that case.
- **`tools/cli/lifecycle.mjs`**
  - New `markerRefusal` and `refuseMarker`. The refusal is exit 1, component `collector`, reason `marker-not-file`, with the manual step in `next`.
  - It runs in every read-only preflight, before the plugin, release or collector changes:
    - `switchPreflight`, used by `update` and `rollback`
    - `initPreflight`
    - `recoveryPreflight`, used when a pending record exists by `init`, `update`, `rollback`, `remove` and `recover`
    - `recover`'s own preflight
    - both branches of `check`
  - `settle` now copies a thrown error's `next` steps into the result.
  - `status` gives a `marker-not-file` warning plus the step in `next`. `doctor` counts it as a problem and exits 1.

## Tests
- `node --test --test-concurrency=1 --test-name-pattern "a switch marker path that is not a regular file" tests/kordrun-repair.test.mjs`: 1 test, 1 pass, 0 fail (29 s).
- `node --test tools/workflow/collector.test.mjs`: 136 tests, 136 pass, 0 fail (173 s).

Two gaps:
- No test calls `restoreInterruptedSwitch` or `installCollector` directly with a folder at the marker path to pin code 1. W-tests could add one.
- I did not run the heavy suites, because the S2 check is still running.
