# Evidence 007: `npm run check` on snapshot S2 (52559bf), Windows and WSL

Both runs used fresh clones of commit 52559bf. The docs and repair round 2 edits in the main checkout did not affect
them. Logs (local only): the coordinator's scratch files `check-win-s2.txt` and `check-wsl-s2.txt`, not committed.

## WSL2 Ubuntu, Node 22.23.5 (clone in the WSL filesystem)

- Exit 1 in 461 s: 1497 tests, 1456 passed, 1 failed, 40 skipped.
- The failure is at `tests/package.test.mjs:186`. The test "AC-03/AC-19: an offline prefix install of the release tarball
  runs the installed CLI end to end (no collector)" runs `check` without `--no-collector`, which exits 7
  (collector-unsupported-platform) on Linux, as the product intends. This is a test defect; see decision 007.

## Windows 11, Node v26.13.1 (clone in the scratch directory)

- Exit 1 in 2065 s: 1516 tests, 1469 passed, 2 failed, 45 skipped. Other agents ran light tests on the same machine
  during this run, so its durations are inflated.
- The two failures:
  - "MA1: an exception after collector-started ... never "nothing changed" with a dead collector" (tests/kordrun-repair.test.mjs)
    failed with `a collector is running` (actual null) after the restore. Repair round 2 changed this test to pin exit 5
    (n1), so it is rerun on the round 2 tree.
  - "private archive installs offline without activating hooks or including audit data" (tests/package.test.mjs, from
    step 6) failed with `spawnSync ... ETIMEDOUT`. Its 60 s npm timeout expired under load.
- All other step 7 suites passed in this run, including the stall regression and the decision 006 tests.

## Consequences

- Both failures are added to repair round 2: decision 007 and dispatch D030.
- Duration risk (MA5): the hosted Windows job has a 15-minute timeout. Its duration is measured on the pull request.
