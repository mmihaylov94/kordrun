Follow-up F001 of the lightweight workflow task (PR #16, branch unchanged, head 16fdc9a). Plan:
docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/follow-ups/F001/plan.md (findings F1 and F3).
User request: follow-ups/F001/prompt.md. Do not commit or push.

Ownership: the new file tests/verify-run-race.test.mjs only (read the existing fixtures freely; W-impl-a adds the file
to package.json's test list). W-impl-b is changing verify-run.mjs/process-runner.mjs in parallel.

Write two regressions, independently of the implementation:

1. Two-process race (F1). Through the real CLI (`node tools/workflow/plugin-runtime.mjs verify run ...`, as the existing
   verify run tests set up a configured version 2 fixture task; reuse tests/verification-v2-fixtures.mjs or the helpers in
   tests/verify-run.test.mjs). The configured command appends one line to a counter file and then holds open until a
   release file exists (bounded, for example 60 s). Use the test-only admission hold, contract:
   environment variable KORDRUN_TEST_VERIFY_ADMISSION_HOLD=<path>; the process writes `<path>.<pid>.reached` and waits
   until `<path>` exists (the hold sits inside admission, after the active-run check, before the claim).
   Sequence: start A with the hold set; wait for A's reached file; start B with the same hold variable; wait until B
   either reaches the hold too or exits; create `<path>` (release the holds); wait until A's command has started; assert
   B ends with exit 3 and `code: 'run-in-progress'`; release A's command; assert A exits 0 with passing evidence; assert
   the counter file has exactly one line. Then a third call returns `already-verified` with zero executions. With the
   current code (no lock) B also reaches the hold and both commands run, so the test must fail there; with the lock B
   blocks on admission and never reaches the hold until A has claimed. Make every wait bounded and fail with a clear
   message; clean up child processes in t.after. Must work on Windows (powershell shell) and Linux (posix shell).
2. Listing failure (F3). `processAlive(pid, { tree: true, platform: 'win32', sinceMs, listProcesses: () => null })` for a
   PID that is not running returns 'unknown' (not false). Run it on every platform (the PID check is real; use a PID of a
   process you started and that has exited).

Then run the new file against the current working tree and report the exact output: the race test is expected to fail
now (both execute) or fail on a missing hook; report which. Do not change the assertions to pass. You will be resumed
to run it again after the lock lands.
