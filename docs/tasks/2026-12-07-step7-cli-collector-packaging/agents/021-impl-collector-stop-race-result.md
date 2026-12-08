<!-- Coordinator note: W-impl-collector (runtime a0cf44189ed0267df) result for D021, extracted from the subagent transcript (final assistant text), as returned. -->

I found the sender. A healthy, just-started collector was being stopped by the product's own restore path. The trigger was a stall in the CLI process that made the health wait give up without asking the collector again. I fixed the wait in `tools/workflow/collector.mjs`, and after the fix both full serial runs passed, 56 of 56 each.

## Root cause
- **Which path:** `waitHealthy` decided purely on wall-clock time. If the CLI process stalls while a probe is in flight, that probe times out and the deadline has passed by the time the event loop resumes, so it returns "not healthy" without probing again.
- **What follows:**
  - `installCollector` takes that as a health timeout and restores the previous install through `restoreFromMarker`.
  - `restoreFromMarker` sends an authenticated `/control/stop` to the new, healthy collector via `stopInstance`.
  - The previous version is then started again.
- **Why it matches your log:** the stop arrives 0.3–3 s after `worker listening`, followed by `supervisor exiting with 0` and later a restart. Status and doctor had the same weakness with a single 1 s probe, which explains the `stopped`/exit 4 reports for collectors that were still running at cleanup.
- **Where the stall came from in the suites:** the release builds in `tests/kordrun-fixtures.mjs` are synchronous and run in the same process as the in-process CLI (`spawnSync` builds of 9–35 s, and `Atomics.wait` while waiting for the cache lock). With two worlds running at once, one world's build blocks the other world's probes. That supports W-tests' hypothesis.

## Evidence
1. **Deterministic reproduction** with the fixture world, a T1 to T2 update with `--wait-seconds 5`, and a 7 s synchronous stall injected during one in-flight probe after the task run:
   - Without the fix, the update ended `restored`, exit 5. The new collector's log:
     ```
     20:53:12.038Z pid=20188 worker listening on 127.0.0.1:57009      (new 1.1.0+7e3085d823ec)
     20:53:18.766Z pid=20188 stop requested
     20:53:18.783Z pid=5896 supervisor exiting with 0
     20:53:19.215Z pid=25548 supervisor started ... version 1.1.0+f9d123145138   (previous restored)
     ```
     The instrumented stack of that stop:
     ```
     D021-STOP pid=29216 port=61649 instance=f2c60d5c-...
         at stopInstance (tools/workflow/collector.mjs)
         at async restoreFromMarker (tools/workflow/collector.mjs)
         at async installCollector (tools/workflow/collector.mjs)
         at async switchRelease (tools/cli/lifecycle.mjs)
         at async withHomeLock (tools/cli/state.mjs)
         at async mutating (tools/cli/lifecycle.mjs)
         at async main (tools/cli/main.mjs)
     ```
   - With the fix, the same stall ended `upgraded`, exit 0. The only `stop requested` was the planned stop of the old 1.1.0+f9d1… instance; the new collector kept running.
2. **Instrumented test runs** (the instrumentation logged the stack, data directory and port of every `stopInstance` call):
   - **Pattern run on the reported failures: 14 of 19 passed.** The only stop logged was a planned `remove`.
     - The two exit-4 failures had no stop at all, and their collectors answered 200 with a fresh heartbeat at cleanup. Those were false "stopped" reports from status.
     - Three failures were `release-manifest-missing` or "tarball does not exist". The build-cache directory was wiped and rebuilt during the run: `cache.log` restarted with misses at 20:43Z. No product code touches `%TEMP%\kordrun-s7-build-cache`. I don't know what wiped it.
   - **Full run with the fix switched off and every build already in the cache: 56 of 56 passed.** All 26 logged stops were planned, and the 2 expired waits were genuine T3 failures (the last probe took 1 ms and got no answer). Without a build stalling the process, the race does not happen.

## Fix (collector.mjs)
- **`waitHealthy`:** after the deadline it makes one final probe with a 3 s timeout before reporting "not healthy". An explicit single probe (`ms <= 0`) is unchanged. This covers the switch, restore, first install, `service start`, `ensureCollectorRunning` and recovery waits.
- **`status`:** a missed probe is retried once with a 3 s timeout before the collector is reported stopped. This covers `kordrun status`, `doctor` and `service status`.
- **Instrumentation removed:** the temporary lines were behind `S7_DIAG_STOP` and `S7_DIAG_NOFIX`. I used names without the `KORDRUN_` prefix because the fixture's `cleanEnv` strips `KORDRUN_*` from child processes. A grep finds no trace left.

## Runs (serial, after the fix)
| Run | Tests | Pass | Fail | Time |
| --- | --- | --- | --- | --- |
| A: cli, recovery, upgrade, default concurrency | 56 | 56 | 0 | 306 s |
| B: same three files with `KORDRUN_S7_TEST_CONCURRENCY=1` | 56 | 56 | 0 | 320 s |
| `tools/workflow/collector.test.mjs` | 136 | 136 | 0 | 129 s |

**Which part each failure belongs to:**
- The early stop of a fresh collector after a missed wait was a product defect; it is fixed and was also a risk on a busy user machine.
- The false status exit 4 was product sensitivity to the harness stall; it is fixed by the retry.
- The missing-manifest and missing-tarball failures came from the build cache being deleted mid-run; that belongs to the harness.

Runs A and B both passed, so concurrency alone does not separate the parts any more once the fix is in.

## For W-tests
- Keep release builds out of the event loop of processes that run in-process CLIs. The `prebuild` option in `suiteOf` or a build in a child process would both work; this is the stall that triggered everything.
- Find out what deleted `%TEMP%\kordrun-s7-build-cache` during my first run, and make the cache read in a way that survives a concurrent prune or rebuild.
- Add a regression test for the stall: block the process for longer than the wait during an in-flight probe after the task run, then expect `upgraded` and the new instance still running.

No commits were made. I killed no processes and used only temp worlds with `DayflowTest-*` task names and non-default ports.
