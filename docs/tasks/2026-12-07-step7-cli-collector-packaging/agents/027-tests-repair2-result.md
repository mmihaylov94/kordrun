<!-- Coordinator note: W-tests (runtime a52b689e5a54f7158) result for D027, extracted from the subagent transcript (final assistant text). Recorded as partial: written but not yet run, by coordinator instruction, as returned. -->

The repair round 2 tests are written. I have not run any of them: the heavy files wait for your clearance, and I used only `node --check`, which passes on every changed file.

Files changed, all under `c:\Users\mmiha\Programming\kordrun\tests\`:
- `kordrun-repair.test.mjs`
- `package.test.mjs`
- `collector-upgrade.test.mjs`
- `kordrun-cli.test.mjs`

**Tests mapped to findings**

- **Linux `check` exit 7** (`package.test.mjs`): on non-Windows platforms `check` now passes `--no-collector`. A second call without the flag must exit 7 with `collector-unsupported-platform`. On Windows the test is unchanged.
- **B1** (`kordrun-repair.test.mjs`):
  - I removed "install inside home" from the refusal list. The other refusals stay: install equal to the home or containing it, equal to or inside the data or Claude directory, or containing the data directory or Claude directory.
  - A new default-layout test uses home H, install `H\collector` and data `H\agent-audit`. It runs `check` before init, init, `check` of the installed home, and `remove`. It asserts the install directory is gone, the data directory and the home survive, and no task is left.
  - A new test refuses an install directory equal to `H\releases`, `H\installation.json` or `H\kordrun.lock`, with nothing changed and no scheduler call.
  - The existing remove-refusal test, for an install directory that holds `layout.json` or `installation.json`, is kept.
- **n1:**
  - The three checkpoint tests (`collector-stopped`, `install-json-replaced`, `collector-started`) now pin exactly exit 5 with outcome `restored`. They also assert no pending record, no marker, no `app.failed`, the previous collector healthy, and `recover` exiting 0 with nothing to recover and nothing changed.
  - The marker-folder test now creates the folder before the update and expects exit 1 before any change. That means an unchanged snapshot, no scheduler call, the collector healthy and the folder untouched. The same update then succeeds once the folder is removed.
- **n2** (new): an injected probe fault fires right after the task is disabled and before the stop. The expected result is exit 5, the same `instance_id` (the collector was never stopped), the task enabled again, and no pending record.
- **n3 and the pinned exit codes:**
  - The old first-install test that accepted exit 4 or 6 is now pinned to exit 6, `next` equal to `['kordrun recover']`, reason `collector-install-failed`, then `recover` finishing and the task enabled.
  - The recovery step in the collector-upgrade restore-failure test accepted exit 0 or 5. It now pins exit 0, `ok` true and a non-null `recovered`.
  - The `recover` assertions elsewhere were already pinned to exit 0.
- **`--ignore-scripts` addendum** (`collector-upgrade.test.mjs:141`, `kordrun-cli.test.mjs:417`): the matchers now require `npm install -g --offline --ignore-scripts "`.

**Guesses I could not check**
- Decision 007 gives no reason code for the refused marker path, so the marker-folder test pins only exit 1, a non-empty message and an unchanged state. I'll add the code once D026 shows it.
- The n2 assertions (exit 5, same `instance_id`) assume the product ends this path as `restored`.
- The existing first-install test (`initForward`) asserts `outcome` equal to `restore-failed`. I2's n3 label change may alter that.
- Any of these may need adjusting on the first run. I will only change an assertion where the exact reason code or message was wrong, and I will report any real product difference.

Once you clear me, I will run `kordrun-repair`, `kordrun-cli`, `kordrun-recovery`, `collector-upgrade` and `package` serially.
