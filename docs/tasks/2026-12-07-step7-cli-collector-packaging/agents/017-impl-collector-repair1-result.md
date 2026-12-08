<!-- Coordinator note: W-impl-collector (runtime a0cf44189ed0267df) result for D017, saved from the task notification text as returned, with HTML entities restored (the background output file is empty). -->

All repair round 1 items are in; nothing is committed or staged, and no `tests/`, docs or I1 files were touched. On the targeted tests, the light run passed. The heavy run first failed 8 tests while other agents' test runs were on the machine; all 8 passed when rerun on their own (counts below).

## Findings: what changed and where
- **MA1 (collector):** in `tools/workflow/collector.mjs:installCollector`, everything after the verified stop is now inside the restore path. That includes the marker write, then `app.old`/`app.failed` cleanup, the renames, `install.json`, and the task create, enable and run. A failure at any of those steps restores from the in-memory record.
  - A failed marker or `app.old` removal after a healthy switch is now only a warning.
  - `restoreFromMarker` swaps back only when `app/` is not already at the previous version, so a stale or half-deleted `app.old` can no longer replace a good `app/`.
- **MA1 (lifecycle):** a thrown collector install no longer reports "nothing changed".
  - `tools/cli/lifecycle.mjs:switchRelease` and `initForward` call the new `verifyPreviousCollector`, which uses the kept marker and then the recorded install.
  - If the previous collector is verified healthy, the result is restored (update: exit 5). Otherwise the pending record is kept and the result is `restore-failed`, exit 6, `next: kordrun recover`.
  - A `restore-failed` result from `installCollector` inside `initForward` now also keeps the pending record (exit 6).
- **MA2:**
  - `lifecycle.mjs:overlapRefusals` is used by `initPreflight`, `check` (no state) and the `remove` preflight. It refuses an install directory that equals, contains or lies inside the home, the data directory or the Claude directory. A data directory inside the home stays allowed.
  - `collector.mjs:uninstallCollector` has a second guard, `installOverlap` with new `opts.protect` (the home and the Claude directory). It refuses before changing anything when the data directory, a protected path, or a `layout.json`, `installation.json`, `kordrun.lock`, `settings.json` or `skills` entry lies inside the install directory (searched to depth 3, skipping the `app*` folders).
  - `removeForward` passes `protect` and treats an overlap as nothing changed: it clears the pending record and exits 1.
  - New helper `machine-local.mjs:pathWithin`.
- **MA3:** `lifecycle.mjs:check(ctx, deps)` now inspects the installation read-only against the candidate manifest.
  - With state it checks like `update`: the guard, `use-rollback`, compatibility, the recorded plugin hash and `managedCollectorRefusals` (which includes the hook check). A pending record gives a `pending-recovery` warning and skips the plugin and collector checks.
  - Without state it checks like `init`: plugin inspection (an edited or schema 1 plugin is refused), collector locations, compatibility, overlap and `collectorPreflight` (hook, unmanaged, foreign, legacy, git, port).
  - It never creates the home, takes the lock or writes state. A smoke run confirmed that the home is not created.
  - Under the test guard, a run without `--task-name` or `--port` skips those two checks and warns `check-partial`, because the guard refuses the default task names and port.
  - `main.mjs` `ACCEPTS.check` now takes `release-hash`, `config-home`, `install-dir`, `port`, `task-name` and `no-collector`; the usage text is updated.
- **MA4:** `collector.mjs:status` recomputes the app version only for `1.1.0+` versions. Older installs get `app_version: null`, `app_changed: null` and a note that the install predates F-05 and its `app/` files were not checked.
- **m1 wiring:** `kordrun check <tgz> --release-hash H` goes through I1's `checkTarball(..., { expectReleaseHash })`, which already exists, so no workaround was needed. A mismatch gives `release-mismatch` (smoke tested).
- **m2:** in `initForward`, a collector refusal or restore after the plugin or release was installed now records the state and returns outcome `installed`, exit 4, the collector refusal and `next: kordrun init`. Exit 1 remains only when nothing changed. Thrown errors use `collector-install-failed` (init) or `collector-switch-failed` (switch), and the `collectorRefusal` default is now `collector-switch-failed`. Error text in messages is reduced to the error code (`errorText`).
- **m3:** `main.mjs:redactResult` redacts every refusal and warning message and every collector or runtime output line in the output step; `next` is left alone. It covers drive, UNC and POSIX paths and no longer mangles `http://` URLs. Text output for `project list` shows the repository folder name and project id instead of the path (`repositoryLabel`).
- **m4:** `lifecycle.mjs:switchPreflight` now uses `managedCollectorRefusals`, which checks for foreign tasks, a git checkout, the legacy task (unguarded only) and a hook mismatch.
- **m5:** `lifecycle.mjs:checkOwnTarball` verifies `--tarball` and compares `release_hash` in the read-only preflight of `init` and `update`.
- **m6:** `report` no longer accepts `--data-dir` (usage, exit 2), set in `main.mjs` `ACCEPTS`.
- **m7:** `lifecycle.mjs:verify --tarball` passes `--release-hash` as `expectReleaseHash` (`release-mismatch`, smoke tested).
- **m8 (product half):** new `collector.mjs` exports `RESTORE_WAIT_MS = 30000`, `RESTORE_WAIT_MAX_MS = 120000` and `restoreWaitOf` (clamps 1 s to 120 s). They are documented in the code.
  - The wait is used by `restoreFromMarker`, `restoreInterruptedSwitch` and `installCollector` (dep `restoreWaitMs`), and by the lifecycle recovery-restore health wait and `verifyPreviousCollector`.
  - `main` deps take a new `restoreWaitMs`, carried as `ctx.restoreWaitMs`. `--wait-seconds` no longer limits restores.
- **m10:** `lifecycle.mjs:recoverPending` now prunes the candidate release on the restore path.

## Reason and exit codes
- New reasons:
  - `collector-location-overlap` (exit 1)
  - `collector-install-failed`
  - `collector-switch-failed`, which now also appears for thrown switches and replaces the old `collector-stop-failed` mislabel
  - `check-partial` (a warning)
- New outcome and exit combination: `init` returns outcome `installed` with exit 4 when the collector part failed after the plugin or release changed.
- Thrown collector errors in `init`, `update` and `rollback` now end in exit 6 `restore-failed` with `next: kordrun recover` (pending kept), or exit 5 `restored` when the previous collector was verified healthy (switch only).
- `check` can now exit 7 (only `collector-unsupported-platform` without `--no-collector`) or 2 (usage).
- `collector.mjs uninstall` returns exit 1 on an overlap.

## Test commands and counts
1. `node --test --test-concurrency=1 tools/workflow/collector.test.mjs tests/collector-version.test.mjs tests/plugin-replace.test.mjs tests/kordrun-guard.test.mjs`: 171 tests, 171 pass, 0 fail (417 s).
   - I added `tools/workflow/collector.test.mjs` beyond the D017 list, because it is the unit suite for the `collector.mjs` changes and was in D006's targeted set. Say if that was not wanted.
2. `node --test --test-concurrency=1 tests/kordrun-recovery.test.mjs tests/kordrun-cli.test.mjs tests/collector-upgrade.test.mjs`: 56 tests, 48 pass, 8 fail (470 s).
   - Each failure was a collector found not healthy, or with null health, right after a successful operation.
   - Other agents' runs were on the same machine at the time (`kordrun-cli.test.mjs` running since 17:56, `kordrun-repair.test.mjs` since 19:43). `tests/kordrun-fixtures.mjs` was also changed at 19:33, during my run. I killed none of their processes.
3. The same three files with `--test-name-pattern` for the 8 failures: 9 tests, 9 pass, 0 fail (the patterns also matched one extra init crash test).
   - Likely cause of the run-2 failures: interference between concurrent runs (fixture ports or the shared build cache), not these changes. This is not proven.
4. Fixture smokes (guarded, temp worlds):
   - `check` with state: `--release-hash` mismatch is refused and a matching hash passes; an edited plugin is refused with `content-changed`.
   - `check` without state: an overlap is refused and the home is not created.
   - `init --install-dir <home>` is refused with `collector-location-overlap`.
   - `verify --tarball --release-hash` mismatch is refused with `release-mismatch`.
   - An installed collector stays healthy for 40 s.
   - `report --data-dir` gives exit 2.

## For W-tests
- **Fault tests for the MA1 window:** cover a marker write that fails, an EBUSY on `app.old` after the stop, and a throw during the switch. Each should end in exit 5 with the previous collector healthy, or exit 6 with the pending record kept. Also cover a throw in `initForward` (exit 6, `kordrun recover`).
- **MA2:** cover an install directory equal to, inside or containing the home, the data directory or the Claude directory for `init`, `check` and `remove` (`collector-location-overlap`). For `collector.mjs uninstall`, cover a `layout.json` or protected path inside the install directory.
- **MA3:** cover a schema 1 plugin refused by `check`, a foreign task, a hook mismatch, `--release-hash`, and that nothing is written. Tests that call `check` without state under the guard should pass `--task-name` and `--port` if they want those checks; otherwise expect the `check-partial` warning.
- **MA4:** add a `collector.test` case with a `1.0.0+` `install.json`: `app_changed: null` and the "predates the F-05 version identity" note.
- **m2:** any test that expects `init` exit 1 after the plugin was installed must expect outcome `installed`, exit 4 and `next: kordrun init`.
- **m3:** add a check that refusal and warning messages and `details.output` contain no absolute paths.
- **m6, m7, m10:** cover `report --data-dir` giving exit 2, `verify --tarball` with a wrong `--release-hash`, and the candidate pruned after a recovery restore.
- **m8:** restore paths now wait up to 30 s by default whatever `--wait-seconds` says, so restore-failure tests take longer. Inject `restoreWaitMs` through main `deps` to shorten them; it is clamped to at least 1 s. Tighten the disjunction at `collector-upgrade.test.mjs:211`.
- **Rerun the heavy files when no other test runs share the machine.**

## Not done
- **Paths with spaces:** the redaction stops at the first space, so the tail of such a path can still show.
- **Partial `check` under the guard:** without `--task-name` and `--port` it skips the task-name and port checks instead of performing them.
- **First-install cleanup:** steps after the task is created (removing `app.old`, removing other candidate tasks, enable, run) are not in a restore path. There is no previous collector to restore; a throw there keeps the pending record and `recover` resumes the init.
- **Not run:** `tests/kordrun-repair.test.mjs` (new from W-tests, not in my list), `npm run check`, `collector-lifecycle.test.mjs`, and anything on Linux or macOS.
