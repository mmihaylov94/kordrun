Follow-up F001 of the lightweight workflow task (PR #16, branch unchanged, head 16fdc9a). Plan:
docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/follow-ups/F001/plan.md (findings F1 and F3 to F6 are yours).
User request: follow-ups/F001/prompt.md. Do not commit, push or touch files outside your ownership.

Ownership: tools/workflow/verify-run.mjs, tools/workflow/process-runner.mjs, tools/workflow/plugin-runtime.mjs (verify run
deps only), tests/verify-run.test.mjs, and the verify run text in plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md and
docs/USER_WORKFLOWS.md. W-tests writes tests/verify-run-race.test.mjs in parallel; W-impl-a owns package.json, CI and the
collector fixtures.

Work in two passes and return after the first.

Pass 1 (now):
1. F1 test hook only, no lock yet. Add a test-only admission hold to `verify run`, inert unless an environment variable
   `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` names a file path. When set, the process writes `<path>.<pid>.reached` (UTF-8, its
   PID) and then waits (polling about every 50 ms, at most 60 s, then continues) until `<path>` exists. Place it inside
   admission: after the completed-evidence recheck and the `runInProgress` check, before scanRuns/allocate/the resume
   claim. Wire it through deps (for example `deps.admissionHold`) so verify-run.mjs still starts no processes and reads no
   environment itself; plugin-runtime supplies it. Document it in one comment as test-only.
2. F3. `processAlive(pid, { tree: true, platform: 'win32', ... })`: a failed or unavailable process listing returns the
   string 'unknown' instead of false (add an injectable `listProcesses` option defaulting to windowsProcessTable so tests
   can force null). `runInProgress` treats 'unknown' as not provably stopped: verify run returns exit 3 precondition
   `run-status-unknown` (details: run_dir, command_id, runner_alive, command_status 'unknown') and runs nothing. The
   already-abandoned rule (R1) is unchanged. Update the doc comment ("A failed process listing counts as not running").
3. F4. In findOnPath, also apply `skip` to the directory of the candidate's resolved target (realpathSync), so a link to
   System32\bash.exe or a WindowsApps launcher placed in another PATH directory is skipped.
4. F5. Verify on this Windows machine whether `statSync` fails and `lstatSync(...).isFile()` succeeds for a real app
   execution alias (for example under %LOCALAPPDATA%\Microsoft\WindowsApps). Record the exact observation in your result.
   Keep the fallback if it is needed for compatibility; otherwise correct the comment to what is true. Do not refuse
   anything accepted before.
5. F6. Skip PATH entries that are not absolute.
6. Focused coverage in tests/verify-run.test.mjs for F4 (skip on Windows-shaped resolution where symlinks can be created;
   skip only on EPERM), F6, and a verify run unit test for `run-status-unknown` with an injected processAlive returning
   'unknown'. Update the docs text for run-status-unknown.
Run only the focused tests you touched (`node --test tests/verify-run.test.mjs`). Report files, the F5 observation, test
output summary and the exact hook contract.

Pass 2 (only when asked): the admission lock (plan F1 acceptance).
