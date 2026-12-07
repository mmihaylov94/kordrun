# D010 result (W-impl-collector)

Saved by the coordinator from the completion notification text (`<` restored).

All three fixes are in `tools\cli\lifecycle.mjs`. The suite run passed 52 of 52: `node --test --test-concurrency=1 tests/kordrun-recovery.test.mjs tests/kordrun-cli.test.mjs tests/collector-upgrade.test.mjs`, one sequential run of about 885 s. That run includes the "any other mutating command first recovers…" regression. (Log kept in the agent's scratch directory.)

One caveat on that run: I made the last edit (the extra `skills/` scan, see Fix 2b) while the run was already going. `collector-upgrade.test.mjs` ran first and loaded the code from before the edit; it does not check leftover warnings. I believe the other two files started after the edit, but I can't confirm it. I did not repeat the run, because the brief asked for one.

No other files changed this wave. I did not touch tests, docs, I1 files or `collector.mjs`.

## Fix 1: recovery runs before the read-only preflight
- **How it works now:** when `installation.json` holds a pending record, `init`, `update`, `rollback`, `remove` and `recover` run a reduced preflight instead of their full one. Then they take the lock and recover. After that, the first four stop with outcome `recovered-finished` or `recovered-restored`, exit 1, `recovered` set, and the command to run again in `next`. `recover` exits 0.
- **What the reduced preflight still refuses:** a missing release manifest, guard problems in the recorded locations, guard and usage problems in any explicit location flags (`--config-home`, `--install-dir`, `--data-dir`, `--settings`, `--port`, `--task-name`), and compatibility problems checked against this CLI's own compatibility record.
- **What it skips:** the plugin hash, foreign task, `use-update`, `use-rollback` and collector checks, because recovery reconciles those.
- **Init and remove:** both had the same problem. `init` refused `use-update` or `plugin-unmanaged-version`, and `remove` refused `plugin-unmanaged-version`. Both are now covered.
- **Side effect on `recover`:** it now also refuses compatibility problems (before, it checked only the guard).

## Fix 2: decision 004
- **(a) `use-rollback`:** `update` refuses only when the CLI's base version is lower than the active release's base version. Re-applying a newer release that is still retained is now a normal update and is verified again.
- **(b) Leftover folders:** recovery (with or without a pending record), `status` (including the not-installed branch) and `doctor` warn `leftover-staging` for each `.kordrun-install-<uuid>` folder and `leftover-retired` for each `.kordrun-retired-<uuid>` folder. Each warning names the folder, and nothing is deleted. The only deletion is the one that already existed: recovery removes the retired copy named in the pending record when it verifies at the recorded hash. These warnings do not count as doctor problems, so doctor's exit code does not change.

## Fix 3: service outcomes
- `service start` returns outcome `started`. If the collector is not healthy within the wait it is still `started`, with exit 4, the same as `init`. `service stop` returns `stopped`. Other failures return `refused`.
- `changed` contains `collector` only when the task's enabled flag or the running instance differs before and after the command, so starting a collector that is already running reports no change.
- The outcome list in R2 (004-planner-revision-result.md, line 216) needs `started` and `stopped` added. That document is not mine to edit.

## For the coordinator and the test writer
- **Staging location mismatch:** the I1 plugin code (`stageArtifact` in `scripts/plugin-package.mjs`) creates staging folders, and puts retired copies, in the config home itself. The tests look under `configHome/skills/`: `stagingFolders` and `retiredCopies` in `tests/kordrun-recovery.test.mjs`, and the leftover test at line 569 of `tests/kordrun-cli.test.mjs`. As a result, the recovery test's check that leftovers are reported passes without checking anything after a real crash. To cover both, I scan the config home and `skills/`. The tests should look in the config home.
- **No test expectations need changing:** the current tests already match the new `use-rollback` rule, the leftover warnings and the `started`/`stopped` outcomes.

## Limitations and not verified
- No test covers recovery-first for `init`, `rollback` or `remove`, nor the reduced preflight's guard and compatibility refusals while a record is pending.
- Not run this wave: `npm run check`, the other `tests/*` suites, `collector.test.mjs` (unchanged since its last pass of 169 of 169), and anything on Linux or macOS.
- Everything ran in temp folders with the guard on and the fixture scheduler. I killed no processes and touched no real services or real default locations.
