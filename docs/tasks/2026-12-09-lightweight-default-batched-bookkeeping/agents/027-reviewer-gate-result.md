R1 to R4 are all fixed and I found no regressions. My gate verdict is a conditional pass: it holds only if snapshot 3's `npm run check` is clean apart from the collector port race and the hosted CI checks on the final head pass. Accepting the port race as an open item is reasonable. I ran no checks.

## R1 to R4

| Finding | Status | Evidence |
|---|---|---|
| R1: old interrupted runs re-checked forever | Fixed | `verify-run.mjs:218-246` reads every run's `abandoned` list and skips those runs in the run-in-progress check. `scanRuns` (`:253-272`) never resumes them or lists them again. Tested at `tests/verify-run.test.mjs:359-397`: an abandoned run whose recorded PIDs belong to a live, unrelated process doesn't block two later runs, and its directory is left untouched. |
| R2: Linux kill skipped after the shell exits | Fixed | `process-runner.mjs:120-129` now always sends SIGKILL to the process group and ignores ESRCH. Windows still uses `taskkill /T`, which needs the shell to be running (`:131-134`). |
| R3: signal path untested | Fixed, POSIX only | `tests/verify-run.test.mjs:400-423` sends SIGTERM and expects exit 143, no surviving grandchild, no further command and no evidence file. It is skipped on Windows, so it runs only on hosted Linux CI. |
| R4: text gaps | Fixed | `ci-wait.mjs:41` wording; the `writeTaskFile` comment is back in place (`plugin-runtime.mjs:387-404`). The signal exit codes and "an abandoned run is never resumed" now appear in `plugin/docs/WORKFLOW.md:272` and `:286`, `docs/USER_WORKFLOWS.md:551-553` and `plugin/skills/test/SKILL.md:56` and `:62`. |

**Implementer B's extra change (abandoned runs are never resumed): acceptable.** Without it, the run-in-progress check would skip a run that could still be resumed and interrupted again, so two runs could overlap. The cost is that going back to the original inputs after a different-input call reruns every command instead of resuming. That costs time but doesn't break correctness, and it's documented. An immediate retry with the same inputs still resumes, which is what criterion 18 requires.

## Remaining findings (all minor, none blocking)
1. **The SIGTERM test may not prove the grandchild was killed.** It sends SIGTERM as soon as the check logs its start (`:410-414`). The grandchild is started a moment later, so the kill can land before it exists and the test still passes. The timeout test (criterion 20) does prove tree killing. A tighter version would wait for a "grandchild started" marker before signalling.
2. **The Windows process listing still fails open.** If the listing fails, an orphan that is still running counts as not running. A different-input call can then abandon that run, and it is never checked again. This is documented (`WORKFLOW.md:282-284`), so it's a known limitation, not a regression.
3. **The new Linux kill path has a negligible PID-reuse window.** In the first 15 s after the shell exits, if the process group has emptied and Linux reuses the shell's PID as a new group leader, the SIGKILL could reach an unrelated group. That is practically impossible with Linux's default PID range, so no change is needed.

## Collector port race
The disposition is acceptable. I confirmed the mechanism at `tests/kordrun-fixtures.mjs:61-69`: `freePort()` binds port 0, closes it and hands the number out. The `handedOut` set only prevents duplicates within one process, so another test file running at the same time can take the port first. The failing test was in the collector suite both times, but a different test each time, and that suite is unchanged. This PR's process-heavy suites plausibly make the collision more frequent, so it may also show up on hosted CI. The right handling is the one in decision 004: an explicit open item that is never reported as passed, with a follow-up to retry the bind on EADDRINUSE.

## Gate verdict
Pass, if all of these hold:
1. Snapshot 3 (fingerprint a6a62a67…) `npm run check` has no failure other than the documented collector port race. A failure in a suite this task added or changed fails the gate:
   - new suites: verify-run, ci-wait, batch-record, route-record, bookkeeping-replay;
   - changed suites: verification, plugin, plugin-install, ci-readiness, verification-dayflow-shape;
   - or any validator failure.
2. The required hosted Linux and Windows checks on the final PR head pass. They are the only real test of these paths:
   - the R3 SIGTERM test;
   - the Linux process-group kill;
   - the real-shell argument corpus on both systems;
   - `pwsh` with the PowerShell preamble.
   If the port race fails a hosted job, rerunning that same head is acceptable only if the rerun and its reason are recorded.
3. The task audit and final report keep the collector race and the not-yet-run live Dayflow pilot as open items.

Files reviewed this round:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md`
