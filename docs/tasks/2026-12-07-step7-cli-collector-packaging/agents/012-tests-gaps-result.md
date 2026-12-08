# D012 result (W-tests)

Saved by the coordinator from the completion notification text.

All 56 tests pass in one sequential run, with no product defect found this round. I ran `node --test --test-concurrency=1 tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs`: 56 passed, 0 failed, 0 cancelled, 0 skipped, in 519.6 s. (Log kept in the agent's scratch directory.) I killed no processes, touched no real services or defaults, and did not run the acceptance script.

## Gap 1: staging location
- **Recovery test helpers.** In `tests/kordrun-recovery.test.mjs`, `stagingFolders` and `retiredCopies` now look in the Claude configuration directory itself, not under `skills/`.
- **Real crash at `plugin-retired`.** That case now asserts that exactly one `.kordrun-install-*` folder is left behind, so the check cannot pass vacuously. It also asserts that `status` reports it as `leftover-staging`, that `recover` reports it by name, and that `recover` does not delete it. Later crash points assert that no staging folder remains.
- **Leftover test.** The planted-folder test in `tests/kordrun-cli.test.mjs` now plants the folder in the configuration directory.

## Gap 2: recovery-first coverage
Four new tests in `tests/kordrun-recovery.test.mjs`:
- **`init` with a pending update.** It recovers first and stops with exit 1 and outcome `recovered-restored`; `recovered` is `{ action: 'update', outcome: 'recovered-restored' }` and `next` contains `kordrun init`; the state is back at T1 with nothing left behind; the rerun then gets `use-update`.
- **`rollback` with a pending rollback (crash at `collector-stopped`).** It recovers first, exits 1 with a `recovered-*` outcome, and names `kordrun rollback`. The plugin, the collector's `install.json` and the state record agree on one release, whichever way recovery went. The rerun either performs the rollback or reports that there is nothing left to do.
- **`remove` with a pending update (crash at `plugin-published`).** It recovers first and exits 1, naming `kordrun remove`. Nothing is removed: the state and the task are intact. The second `remove` then succeeds.
- **Guard violations while a record is pending.** Four cases are refused (`--config-home` inside the redirected real `.claude`, `--port 4319`, `--task-name DayflowTokenCollector`, a `--home` inside a real root), each with the right reason and component `guard`, recovering nothing. The pending record, the full snapshot and the scheduler calls are unchanged. A normal `recover` still works afterwards.

## Notes
- The release, tar-reader, compat, collector-version, plugin-replace, guard and package suites were not rerun in this wave. They were last green at the earlier counts: 22, 14, 10, 11, 12 and 12, with package at 1 new test.
- A sequential run with `--test-concurrency=1` is about 8.7 minutes on this machine. That is relevant to the 15-minute CI budget if these three files run in the hosted job.

Files changed: `tests\kordrun-recovery.test.mjs`, `tests\kordrun-cli.test.mjs`.
