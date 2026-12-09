The D018 repair round is done, but one test in the requested suites still fails. It's a test-fixture problem in a file I don't own, explained below. Requested suites: 87 tests, 85 pass, 1 fail, 1 skipped. `tests/plugin.test.mjs` also passes 13/13. Nothing was committed and no tests were edited.

**Changes by finding**
- **M1:**
  - **Interrupt handling:** `runLine` now registers handlers for SIGINT, SIGTERM, SIGHUP, SIGBREAK (Windows only) and process exit. They kill the command's process tree first (`taskkill /T /F` on Windows, the process group on Linux), then exit with 128 + the signal number.
  - **Recorded PIDs:** `state.json` now records the runner PID and the active command's PID. A retry while either is still alive exits 3 `run-in-progress` and runs and writes nothing.
  - **Windows behavior:** when the runtime is hard-killed, Node ends the shell but not the command the shell started, so checking only the shell PID let the retry go ahead. I checked this directly with bash and powershell.exe. Checking an active command therefore looks further:
    - On Windows it lists processes through Windows PowerShell and finds any process the dead shell started at or after the command's start time (2 s tolerance).
    - On Linux it checks the command's process group.
    - If the process listing fails, the command counts as not running.
- **M2:** an invalid gh parameter now exits 3 `gh-parameter-invalid`. It is checked before the polling loop and also caught inside it. If an evidence directory exists, `wait.json` is still written with outcome `gh-parameter-invalid`.
- **m2:** empty, `.` and `..` segments are now rejected in the slug and the branch.
- **m3:** with `--once`, a failed observation now gives outcome `observation-failed`.
- **m4:** the run list is now sorted in route order.
- **m5:** `abandoned_runs` lists only the runs this call abandoned. Runs abandoned by an earlier call stay on disk untouched and are not listed again.
- **Windows file-lock regression I introduced, now fixed:** the first `state.json` was created as a hard link, and rewriting it later failed with `EPERM` on Windows. It is now always written by rename. Renames over an existing file also retry briefly on `EPERM`/`EACCES`/`EBUSY` (up to 21 attempts, about 2.3 s in total). This fixed the criterion 19, 22 and 25 failures, and the criterion 18 tests now pass.

**Exact new codes and fields**
- **`run-in-progress`:** exit 3, with details `{run_dir, command_id, runner_alive, command_alive}`.
- **`state.json`:** contains `{schema_version, kind, identity, started_at, abandoned, active}`.
  - `active` is `{runner_pid, child_pid, command_id, sequence, started_at}` while a run is going. It is null after the last command.
- **`gh-parameter-invalid`:** exit 3. Details are `{parameters}` when caught before the loop, or `{evidence_dir, wait_path}` when caught inside it.
- **`--once` outcome:** `observation-failed`.
- **New `process-runner.mjs` exports:**
  - `processAlive(pid, {tree, sinceMs, platform, env})`
  - `ghParameterProblems({slug, branch})`
  - `POWERSHELL_PREAMBLE`
  - an `onStart(pid)` option on `runLine`
- **New injected dependencies:**
  - for verify run: `processAlive(pid, options)` and `pid`
  - for ci wait: `ghParameterProblems`

**For the test writer:** the failing test is "ci wait: a base branch the gh templates refuse is a precondition (exit 3 gh-parameter-invalid) ... (repair M2)". Its setup fails at `runtime start` because the config loader rejects the invalid `/repository/default_branch`, so ci wait is never reached. The test needs another route, such as calling `ciWaitMain` directly with injected dependencies, or using a slug or branch that only the gh checks reject.

**Limitations**
- If a process ID has been reused, the check can wrongly report a run as still going, which only makes it refuse more often.
- Detection on Windows only finds processes the dead shell started directly. If an intermediate process has also ended, the processes it started are not found.
- The Linux paths (process group, signals) and pwsh were not tested here; everything ran on Windows with Git Bash and powershell.exe.

**Files changed**
- c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md
