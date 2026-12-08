<!-- Coordinator note: # D050 result: W-tests, repair 1 tests (F001), as returned. -->

D050 result: W-tests repair 1

All 16 tests in `tests/kordrun-collector-ownership.test.mjs` pass: 8 packaged-CLI tests from D045 plus 8 new ones. The file ran with `node --test --test-concurrency=1 tests/kordrun-collector-ownership.test.mjs` and exited 0 (`ℹ pass 16`, `fail 0`, `skipped 0`). I ran only this file, not `npm run check` or the acceptance script.

**Files changed**
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-collector-ownership.test.mjs` is the only file I edited. I added the imports the new tests need, one packaged-CLI test inside the existing suite, and a second `describe` block, "collector module and collector.mjs directly".
- I did not touch `package.json`, product code, docs or the task audit.

**Isolation**
- The new block runs in temporary directories under `workspace()`, with `createDenyScheduler` where a scheduler is needed.
- The standalone uninstall test calls `main([...], { platform: 'linux', ... })` in-process, so no scheduler is reached and no child process starts.

**New tests**
1. **Packaged CLI, case 5.**
   - A regular file named `app` sits in a pre-existing install directory.
   - `kordrun check` is refused with `collector-dir-not-empty` (exit 1), and `collector-unmanaged` is not among the refusals.
   - Directory and world snapshots are unchanged, and the fake scheduler recorded no changes.
2. **Acceptance 3, foreign top-level entry.**
   - A first `installCollector` returns code 1, outcome `refused`, reason `collector-dir-not-empty`.
   - The install directory snapshot is unchanged, there is no `app.new`, the data directory was never created, and there were no scheduler changes.
3. **Acceptance 3, foreign file inside `app/`.** Same refusal, with the tree unchanged, no `app.new` and no data directory.
4. **Acceptance 3, owned leftovers.**
   - The directory holds an `app.new` containing all `COLLECTOR_APP_FILES` and an owned `.<uuid>.tmp` file.
   - The first `installCollector` gets past the ownership check. The deny scheduler then fails with "the scheduler must not be reached: create".
5. **Acceptance 5, standalone uninstall.**
   - `main(['uninstall', '--install-dir', X, '--data-dir', Y])` returns 0.
   - `app/` and `install.json` are removed. `notes.txt` and the `keep/` folder with its file remain, byte-identical.
6. **Foreign file inside `app/`.**
   - `kept_entries` is `['app/extra.txt']`, `app/` remains holding only that file, `install.json` is removed, and `install_removed` is false.
7. **Non-owned names.**
   - A regular file named `app` and a folder named `install.json` (with an inner file) are both kept.
   - `kept_entries` includes both names, the tree is unchanged, and `install_removed` is false.
8. **Link named `app.old`.**
   - A junction (Windows) or symlink named `app.old` is kept, and the link itself remains.
   - The target's snapshot is unchanged, the owned `app` is removed, and `install_removed` is false.
9. **Linked install directory.**
   - The install directory is a link to a folder holding `app/`, `install.json` and `notes.txt`.
   - `app/` and `install.json` are removed from the target, `notes.txt` remains, the link remains, and `install_removed` is false.
   - The result has code 0.

**D049 dependency**
- Every new test passed on the first full run against the tree I had, where `tools/cli/lifecycle.mjs` and `tools/workflow/collector.mjs` already showed as modified. Nothing failed because of missing D049 changes.
- I could not tell from `git status` whether D049 had finished. The run covers whatever version of those two files was on disk, so rerun after D049 lands to confirm.

**Test-side fix**
- The first run had one failure, in the owned-leftovers test. My helper passed a single candidate name, but `installCollector` takes two (`[other, chosen]`), so `task_name` was undefined and `collectorTaskXml` threw a `TypeError`.
- That was a mistake in my helper, not a product defect. The helper now passes `DayflowTest-ownership-a` and `-b`. No assertion was weakened.

**Not driven**
- Junction creation worked on this Windows machine, so neither link test skipped. On a machine that cannot create links, both skip rather than fail.
- The standalone CLI is tested through `main()` in-process, not as a spawned `collector.mjs`, to avoid the real scheduler on Windows.
