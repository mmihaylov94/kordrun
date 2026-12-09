# D037 result: runner fixes pass 1 (W-impl-b)

Status: completed (pass 1). Verbatim final report returned by runtime a68c3a960cf1fc832. Telemetry from the task notification:
185717 subagent tokens, 42 tool uses, 1185181 ms.

---

Pass 1 is done: the test-only admission hold is in place and F3 to F6 are fixed, with no lock yet. On this Windows machine, `node --test tests/verify-run.test.mjs` ran 28 tests: 24 pass, 0 fail, 4 skipped. Nothing was committed or pushed.

**Hook contract (F1, test-only):**
- **Inert by default:** it only exists when the environment variable `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` is set to a file path. A relative path resolves against the runtime's working directory.
- **Behavior:** verify run writes `<path>.<pid>.reached` (UTF-8, its decimal PID). It then checks every 50 ms whether `<path>` exists, for at most 60 s, and continues either way.
- **Where it pauses:** after the completed-evidence recheck, the run-status checks and shell resolution, and just before `scanRuns`/`allocate`/the resume claim.
- **Wiring:** `plugin-runtime.mjs` reads the variable and passes the hold to verify run as `deps.admissionHold`. `verify-run.mjs` still reads no environment and starts no processes. Both places carry a test-only comment.
- **Not yet run end to end:** I haven't exercised the hold through the CLI; W-tests' race test will be the first to.

**F3:** a failed Windows process listing is now "unknown", and verify run refuses.
- `processAlive(pid, { tree, sinceMs, platform, env, listProcesses })` returns true, false, or `'unknown'`. `'unknown'` only happens with `tree` on Windows, when the listing fails, throws or is unavailable. `listProcesses` is injectable and defaults to the PowerShell listing.
- Checked directly: a listing returning null gives `'unknown'`, a throwing listing gives `'unknown'`, an empty listing gives false.
- If no run is provably alive but a command's status is unknown, verify run exits 3 `run-status-unknown` with details `{run_dir, command_id, runner_alive: false, command_status: 'unknown'}`, and runs and writes nothing.
- A provably alive run still gives `run-in-progress`, and the already-abandoned rule (R1) is unchanged.

**F4:** shell lookup now also skips a candidate whose resolved target sits in System32 or WindowsApps. If the target can't be resolved, the PATH directory decides, as before.

**F5 observation** (Windows 11, Node v26.13.1): I checked all 39 `.exe` aliases under `%LOCALAPPDATA%\Microsoft\WindowsApps`, including `bash.exe`, `wsl.exe`, `winget.exe` and `python.exe`. For every one:

| Call | Result |
|---|---|
| `statSync` | throws EACCES |
| `lstatSync` | reports a symbolic link, `isFile()` false |
| `realpathSync` | throws EACCES |
| `readlinkSync` | returns the target |

So the fallback never accepted app aliases, and the comment claiming it did was wrong. I kept the fallback so nothing accepted before is refused, and rewrote the comment to state this observation. One consequence: a pwsh available only as a Microsoft Store alias is not found. That was already true before D028.

**F6:** PATH entries that are not absolute are skipped.

**New tests in `tests/verify-run.test.mjs`:**
- **F4:** `verify run: a bash.exe link in another PATH directory that resolves into System32 or WindowsApps is skipped (F001 F4)`.
  - It starts with a directory-junction case that needs no privilege, then file-symlink cases into System32 and WindowsApps, plus a control showing a regular file is still found.
  - The file-symlink part skips only on EPERM, and did skip here, so it has only run on this machine up to the junction case.
- **F6:** `verify run: shell lookup skips PATH entries that are not absolute (F001 F6)`. It skips only if the temp directory is on a different drive from the working directory.
- **F3:** `verify run: an unfinished run whose command status is unknown refuses with run-status-unknown and runs nothing (F001 F3)`.
  - It calls `verifyRunMain` directly with a planted `state.json` and an injected `processAlive` that returns `'unknown'`.
  - It swaps `process.env` to the fixture's environment for the duration of the call.

**Results:**
- With the old code temporarily restored, F4 fails (at the junction case), F6 fails, and F3 fails (it gets `run-in-progress`). With the fix, all three pass apart from the EPERM skip.
- The 4 skips in the full run are the D028 symlink test and the F4 symlink part (EPERM here), the R3 SIGTERM test (POSIX only), and criterion 24 (Git Bash is always found on this machine).

**Docs:** `run-status-unknown` is now described in `plugin/docs/WORKFLOW.md` (together with the shell-lookup rules, replacing "counts as not running"), `plugin/docs/AUDIT.md` and `docs/USER_WORKFLOWS.md`.

**Outside my ownership:** `plugin/skills/test/SKILL.md` describes `run-in-progress` but doesn't mention `run-status-unknown` yet. It needs a line from whoever owns it this round.

Pass 2 (the admission lock) is waiting for your go.

Files changed:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
