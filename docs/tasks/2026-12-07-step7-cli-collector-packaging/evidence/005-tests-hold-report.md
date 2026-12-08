# Evidence 005: W-tests report after the coordinator hold (D020 follow-up)

W-tests (runtime a52b689e5a54f7158) received the hold message and stopped. Its final report arrived as a task notification; this is the coordinator's summary of its claims, not a verified result.

- No tests were run and no edits made after the hold. It killed only its own runs, including a hung `node --test tests/kordrun-cli.test.mjs`, PID 8828, killed by PID. Throwaway `kordrun-s7-world-*` folders were left in the OS temp directory.
- **Added since D018:**
  - Five MA1 switch-window tests in tests/kordrun-repair.test.mjs. The marker-folder fault ends in exit 6 because the restore succeeds but `rmSync` of the marker folder fails, so the test accepts exit 5 or 6.
  - Fixes to the release identity test, the m2 test (now a collector refusal giving exit 4), the m4 call-log test, and the package `check --install-dir` test.
  - A `prebuild` option in `suiteOf`, used by the four step 7 heavy files. It is untested in a clean run.
  - Temporary diagnostics (`diagnose`, `probeWhy`, writing `kordrun-s7-diag.log`). These are to be removed.
- **D020 refuted:** `kordrun-s7-skipped-kills.log` was never created in three runs, so no foreign PID was killed. At cleanup the failing worlds' collectors answered `/health` with 200, after `status` or a test probe had reported them stopped or null shortly before.
- **Unverified hypothesis:** the release builds and cache-lock waits (`spawnSync`, `Atomics.wait`) run in the same process as the in-process CLI. With two worlds side by side, one world's build stalls the event loop, and the other world's 1 s health probes time out.
- **Unfinished:** a clean run of cli, recovery and upgrade; final MA5 timings; verification of `prebuild`; removal of the diagnostics.
