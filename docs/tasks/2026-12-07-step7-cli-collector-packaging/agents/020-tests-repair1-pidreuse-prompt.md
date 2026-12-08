# D020: W-tests (resume of D019), fix the fixture PID-reuse race and rerun

Your D019 stop left two timing runs behind in the coordinator scratchpad, `final2-cold` and `final2-warm`:
- kordrun-repair passed 31/31 in both.
- kordrun-cli failed 1 in the cold run and passed 30/30 in the warm run.
- kordrun-recovery failed 1 in the cold run.

The same two tests also failed in your earlier `after2-cold` run:
- "AC-09 (decision 004): a leftover .kordrun-install-<uuid> staging folder ..."
- "AC-13: an update that dies after plugin-published is restored by kordrun recover ..."

Both show the collector `stopped` (`healthy: false`) right after a successful operation. This began when `suiteOf`
started running worlds two at a time.

## Coordinator diagnosis (verify it, do not take it on trust)

On a stop, `stopInstance` (tools/workflow/collector.mjs) treats a fresh lock with `alive(lock.pid)` as still running.
After the wait, `verifySupervisor` asks `processDetails(lock.pid)`.

In the fixture, `createExecStub`'s `powershell.exe` stub vouches for **any** PID ever recorded in this world's
`pids.json`, including supervisors that already exited. On Windows a PID is reused quickly. Another world's supervisor
can get it, the stub returns this world's command line and an old creation time, and the `taskkill` stub then kills the
other world's collector.

In production the real `processDetails` checks the command line against this install directory, so a foreign process
is not matched. This is a fixture hole, not a product defect. If you find otherwise, report it with evidence instead.

## Fix (tests/kordrun-fixtures.mjs only)

- The PowerShell stub vouches only for supervisors this world spawned that have **not exited**. Track exits with
  `child.on('exit')` in `spawnSupervisor`, and keep that record separate from `pids.json` if other code needs the full
  history.
- The `taskkill` stub must not kill a PID that is not a live supervisor of this world. Record the call and skip it.
- Keep the default concurrency of 2.
- Then run, serially per file, with the default suite concurrency:
  `node --test --test-concurrency=1 tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs`
  - Run it twice with a cold build cache.
  - Run it once with a warm cache.

  Report counts and wall times for each run.

You are the sole test runner. Edit only tests/**. Do not commit. Never kill processes by image name. Keep your turns few.

Return:
- The diagnosis: confirmed or refuted, with evidence.
- The change.
- Each run with its counts and times.
- The final per-file wall times from `final2-cold` and `final2-warm`, plus these runs, for MA5.

Addendum: the warm run then finished with collector-upgrade at 8 passed and 1 failed, in 102 s. "AC-10: an upgrade disables the task, ..." hit
`TypeError: Cannot read properties of null (reading 'collector_version')` at tests/collector-upgrade.test.mjs:71. That is a
null health right after a successful upgrade, the same signature. Release passed 22/22 in 117 s. Add collector-upgrade to the reruns.
