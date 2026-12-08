<!-- Coordinator note: W-impl-collector (runtime a0cf44189ed0267df) result for D026, extracted from the subagent transcript (final assistant text), as returned. -->

Repair round 2 is done for B1, n1, n2, n3, n5 and the D3 addendum. The light suites passed 148 of 148, and the default Windows layout now gets through `check`, `init` and `remove`. Nothing is committed, and only the light runs the brief allows were made.

## Changes
- **B1, `tools/cli/lifecycle.mjs:overlapRefusals`**:
  - **Home:** an install folder inside the home is now allowed (the default `<home>\collector`). It is refused when it equals or contains the home, or equals or contains `installation.json`, `kordrun.lock` or `releases/`.
  - **Beyond the decision:** I also refuse an install folder inside `releases/`, because the release store gets pruned. Say if you want that dropped.
  - **Data and Claude folders:** still checked in both directions.
  - **Remove:** `removeForward` now passes `protect: [home, …homeEntries(home)]` and `around: [config_home]` to `uninstallCollector`. New helper `homeEntries`; `STATE_FILE` and `LOCK_FILE` are now imported.
- **B1, `tools/workflow/collector.mjs:installOverlap`**: same rule. The data folder and the new `opts.around` paths are checked in both directions; `protect` paths are refused only when the install folder equals or contains them. The `uninstallCollector` docblock is updated.
- **n1, `collector.mjs:restoreFromMarker`**: the final cleanup (removing `app.failed` and the marker) now only warns, so a healthy restore stays a restore (exit 5).
- **n1, `collector.mjs:readSwitchMarker` and `restoreInterruptedSwitch`**: a marker path that is not a regular file (a folder or a link) is refused before any change. The new reason is `marker-not-file`, exit 6, and the message gives the manual step: inspect it, remove it by hand, check that `app/` and `install.json` match, then run `kordrun recover` again.
- **n2, `collector.mjs:ensureCollectorRunning`**: when the collector already answers but its own task exists and is disabled, the task is enabled without being run again.
- **n3, `lifecycle.mjs:initForward`**: a thrown first install (no previous collector) gets component state `install-failed`, reason `collector-install-failed`, and a message saying no collector was running before. Exit 6 and `kordrun recover` are unchanged. With a previous collector, the state stays `restore-failed`.
- **n5, `tools/workflow/machine-local.mjs`**: `pathWithin` moved above the `insideRealDefault` comment, so the comment documents the right function again.
- **D3 addendum, `lifecycle.mjs:cliInstallCommand`**: it now prints `npm install -g --offline --ignore-scripts [--prefix "<prefix>"] "<tgz>"`.

## Reason and exit codes
- **New:** `marker-not-file` (exit 6, nothing changed).
- **New component state:** `install-failed`, on init's first-install throw.
- **Changed:** `collector-location-overlap` no longer fires for an install folder inside the home, and its message wording changed.
- **Changed:** a cleanup failure after a healthy restore is now exit 5 instead of exit 6 with `restore-error`.

## Tests
- **`node --test --test-concurrency=1 tools/workflow/collector.test.mjs tests/kordrun-guard.test.mjs`**: 148 tests, 148 pass, 0 fail, 527 s.
- **B1 unit check of `installOverlap`** (scratch script, no services):
  - The default `<home>\collector` with data in `<home>\agent-audit` is removed.
  - These are refused and kept: install equal to the home, install equal to `releases`, install containing the data folder, install inside the data folder, install inside the Claude folder.
- **Fixture smoke of the default layout** (home H, install `H\collector`, data `H\agent-audit`; guarded temp world):
  - `check` without state exits 0, `check` with state exits 0, and `remove` exits 0 with the data kept and the install folder gone.
  - `init --install-dir H\releases` is refused with `collector-location-overlap`.
  - `init` exited 4 (`collector-unhealthy`). This comes from the fixture: the file scheduler starts collectors for `world.installDir`, not the custom install path. The overlap guard passed.
- **Not run:** the heavy suites, because of the instruction to stay light while the S2 check runs.

## What W-tests must adjust
- **`tests/kordrun-repair.test.mjs:238`:** expect an install folder inside the home to be accepted.
  - Add a default-shape case (home H, install `H\collector`, data `H\agent-audit`) for `init`, `check` and `remove`. A custom install path needs a world whose scheduler is bound to it.
  - Keep refusals for an install equal to the home, containing the home, and equal to, containing or inside `releases`.
- **n1:** pin the MA1 checkpoint and fault tests to exit 5 and assert that recovery finishes. The marker-folder test should now expect reason `marker-not-file` (formerly `marker-invalid`) with exit 6 and nothing changed.
- **n2:** add a case where the collector answers, its task is disabled, and `recover` or `ensureCollectorRunning` is run. Expect the task enabled and no second start.
- **n3:** a thrown first install gives exit 6, reason `collector-install-failed`, component state `install-failed` and `next: kordrun recover`.
- **D3:** update the `npm install -g --offline --ignore-scripts` regexes at `tests/collector-upgrade.test.mjs:141` and `tests/kordrun-cli.test.mjs:417`.
