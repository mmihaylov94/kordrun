# D021: W-impl-collector (resume), find who stops a freshly started collector

Since repair round 1, the step 7 suites keep failing intermittently with a collector that is `stopped`, or has null health,
right after a successful operation. The tests:
- kordrun-cli: AC-06, AC-09, AC-14, AC-15
- kordrun-recovery: AC-13 plugin-published
- collector-upgrade: AC-10

These suites all passed in the S1 check before repair round 1. Your own D017 heavy run saw 8 such failures.

## Evidence

W-tests added a diagnostic hook in tests/kordrun-fixtures.mjs. When a world's collector is found gone, it writes
`kordrun-s7-diag.log` to the OS temp directory: `%TEMP%\kordrun-s7-diag.log`, which is `/tmp/kordrun-s7-diag.log` in Git
Bash. Every `health-null` entry shows the same sequence in the collector's own log:

    2026-12-07T20:18:09.088Z pid=4468 worker listening on 127.0.0.1:64715
    2026-12-07T20:18:09.357Z pid=4468 stop requested
    2026-12-07T20:18:09.411Z pid=18740 supervisor exiting with 0

The gap from listening to `stop requested` is 0.3-3 s. `stop requested` is the authenticated `/control/stop`, so only a
caller holding this world's control token sends it. In practice that is `stopInstance` on this data directory, called by
the product in the same world, or by a test step.

The fixture PID-reuse hole has been closed, with live supervisors only (D020). It did not remove the failures, so the
PID-reuse explanation is refuted.

Coordinator suspicion, unverified: one of the round 1 changes calls `stopInstance` (or a restore or cleanup path) on
this world's data directory and port after the new collector became healthy. Candidates:
- the MA1 restore wrapping in `installCollector`
- `restoreFromMarker` running after a healthy switch
- `verifyPreviousCollector` in lifecycle
- `recoverPending` with the m10 prune
- the `remove` and `uninstall` paths
- a stale-marker path in `ensureCollectorRunning` or `restoreInterruptedSwitch`

A concurrent world cannot send it: it does not hold this world's token.

## Task

1. **Find the sender.** For diagnosis only, you may temporarily make `stopInstance` append a stack trace, data
   directory and port to the diag log when an env var such as `KORDRUN_S7_DIAG=1` is set. Then run the failing tests
   by name pattern on the current tree:

       KORDRUN_S7_DIAG=1 node --test --test-concurrency=1 --test-name-pattern "AC-09|AC-13: an update that dies after plugin-published|AC-10|AC-14|AC-15|AC-06" tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs

   Remove the instrumentation afterwards.
2. **Fix it in product code**, if it is a product defect. A healthy, just-switched collector must never be stopped by
   the operation that started it. Report exactly which path did it and why.
   - If the stop comes from a test step, or from the fixture's sequence of operations, report that with evidence instead
     and change nothing in tests/. W-tests owns tests/.
3. **Verify.** After the fix, run the three files fully, serially, twice:
   `node --test --test-concurrency=1 tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs`.
   Then run `tools/workflow/collector.test.mjs` once.

## Rules

- Ownership as in D017: tools/cli/lifecycle.mjs, state.mjs, main.mjs, bin/kordrun.mjs, tools/workflow/collector.mjs,
  machine-local.mjs.
- You are the sole test runner now, and the W-tests run has finished.
- Do not commit.
- Use only isolated homes, `DayflowTest-*` task names and non-default ports. Never touch the live collector or
  `~/.claude`.
- Never kill processes by image name.
- Keep your turns few. Use Grep and targeted reads.

Return:
- The root cause, with evidence: diag log lines and the stack trace.
- The fix: file and function.
- Run counts and times.
- Anything W-tests must change.
