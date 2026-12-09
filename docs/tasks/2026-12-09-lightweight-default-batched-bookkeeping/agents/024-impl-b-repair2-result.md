Repair round 2 (D024) is done. `node --test tests/verify-run.test.mjs tests/ci-wait.test.mjs` ran 46 tests: 44 pass, 0 fail, 2 skipped. The test writer's new R1 test passes, and so does the `gh-parameter-invalid` test that failed last round, now that its fixture is fixed. Nothing was committed and no tests were edited.

The two skips are the test writer's own conditions:
- **R3 SIGTERM test:** POSIX only, because Windows ends a process on SIGTERM without running its handlers. It needs hosted Linux CI.
- **Criterion 24 (`shell-unavailable`):** Git Bash is installed at its default location on this machine, so the shell is always found.

**Changes**
- **R1:**
  - `runInProgress` now skips any run directory that any run's `state.json` lists in `abandoned`. That list was the confirmation that nothing was running there.
  - `scanRuns` now never resumes an abandoned run either, and no longer lists it as abandoned again. This goes slightly beyond the brief: without it, a resumed and then re-interrupted abandoned run would be skipped by the in-progress check, and two runs could overlap.
  - The abandoned-list reading is now one shared helper.
  - I did not do the optional creation-time comparison on Windows. Tests run with an injectable or faked clock, and a clock set in the past would make a live runner look like a reused PID, which would allow overlapping runs. The R1 skip already removes the reported scenario.
- **R2:** on non-Windows, the interrupt and exit kill now always sends SIGKILL to the process group, even after the shell has exited. ESRCH is ignored, and other errors fall back to killing the child itself. Windows keeps `taskkill /T`, which needs the shell to be running.
- **R4:**
  - **ci wait text:** the `observation-failed` next action now reads "gh could not read the PR or its runs (three polls in a row, or the single poll of --once): check gh authentication and the network, then wait again."
  - **Doc comment:** the `writeTaskFile` comment is back above `writeTaskFile`, and `replaceFile` keeps its own.
  - **Test skill:** `plugin/skills/test/SKILL.md` now documents the signal exit codes and Ctrl+Break, and says an abandoned run is never resumed or checked again.

**Signal exit codes** (128 + signal number, only while a command is running; no JSON output and no evidence file; a retry with the same inputs resumes the run):

| Signal | Exit code |
|---|---|
| SIGINT | 130 |
| SIGTERM | 143 |
| SIGHUP | 129 |
| SIGBREAK (Windows only) | 149 |

A signal that arrives between commands gets Node's default handling, not these codes.

**Still open**
- The Linux process-group and signal paths, and `pwsh`, have only been reasoned through, not run. They need hosted CI.
- Per decision 004, the coordinator still has to add the exit codes to `WORKFLOW.md` and `USER_WORKFLOWS.md`.

**Files changed**
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md
