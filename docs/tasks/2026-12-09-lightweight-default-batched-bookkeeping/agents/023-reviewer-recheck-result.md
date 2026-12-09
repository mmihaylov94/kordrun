Seven of the nine re-checked findings are fixed: M2, m1, m2, m3, m4, m5 and m6. M1 is fixed for the actual interruption, but the fix adds a new major problem; m8 is fixed in WORKFLOW.md. Rejecting m7 is acceptable. My provisional verdict is not ready yet: the gate can close after the new problem below (R1) is fixed or explicitly accepted, and only if snapshot 2's `npm run check` passes. I did not run any checks.

## Re-check of the original findings

| Finding | Status | Evidence |
|---|---|---|
| M1 orphan on interrupt | Fixed, with a new problem (R1) | `process-runner.mjs:119-150` kills the command tree on SIGINT, SIGTERM, SIGHUP, SIGBREAK and exit; handlers are removed when the command finishes (`:207`). `verify-run.mjs:363-369` and `:384-428` record the PIDs and refuse with `run-in-progress`. Tested at `tests/verify-run.test.mjs:302-311`. |
| M2 gh parameter crash | Fixed | Checked before polling (`ci-wait.mjs:151-156`) and caught inside the loop, writing `wait.json` (`:266-272`). Tested at `tests/ci-wait.test.mjs:492-506`: no `gh` call, no stack trace. |
| m1 WORKFLOW.md out of date | Fixed | `plugin/docs/WORKFLOW.md:307-317`: `verification-not-checked`, `verification_checked`, and `code`/`message`/`details`. |
| m2 `..` in slug | Fixed | `process-runner.mjs:262-266`; refused cases at `tests/ci-wait.test.mjs:607-610`. |
| m3 `--once` failure read as `pending` | Fixed | `ci-wait.mjs:240`; tested at `tests/ci-wait.test.mjs:508-528`. |
| m4 run order | Fixed | `verification.mjs:1173-1174` sorts the run lines by sequence. |
| m5 abandoned runs relisted | Fixed | `verify-run.mjs:241-262`; documented at `WORKFLOW.md:271-272`. |
| m6 test typo | Fixed | `tests/verify-run.test.mjs:518` now reads `'C:\Program Files'`. |
| m7 rejected | Acceptable | Every `prompts/NNN.md` file is saved by the runtime, and the rule is now documented at `WORKFLOW.md:377`. Forging one would need write access to the task folder, which already defeats every audit check. |
| m8 scrubbing side effects | Documented in WORKFLOW.md | `WORKFLOW.md:260-262` and `:322-323`. I didn't check USER_WORKFLOWS.md or AUDIT.md for the same text. |

## New findings

**Major**

**R1. Old interrupted runs are re-checked forever, which can block every later run.**
- **Where:** `runInProgress` (`verify-run.mjs:222-232`) checks every run directory that has no verification file. Interrupted runs that a later call abandoned keep their recorded `active` PIDs permanently. A signal exit (`process-runner.mjs:142`) also leaves `active` set.
- **Effect:** every future `verify run` in the task re-checks those dead PIDs.
  - On Windows a dead command PID triggers a Windows PowerShell process listing (`process-runner.mjs:156-168`, 30 s timeout), once per such run, on every call.
  - Windows reuses PIDs quickly. If an unrelated process later takes the recorded runtime or shell PID, every `verify run` in the task fails with `run-in-progress` for as long as that process lives. There is no flag to override it; the only way out is editing audit files.
- **This is the common path:** interrupt, fix the code, rerun with the new content. That rerun abandons the old directory.
- **Fix:** skip run directories already listed in any run's `abandoned` list; `scanRuns` already builds that set at `verify-run.mjs:245-246`. This is safe because the call that abandoned the run had just confirmed nothing was running there. Optionally, also compare the process creation time from the Windows listing with `active.started_at`, so a reused PID isn't counted as alive. Add a test: an abandoned run whose `active.runner_pid` belongs to a live unrelated process must not block a new run.

**Minor**
- **R2.** `killTreeNow` returns early once the shell has exited (`process-runner.mjs:121`). On Linux, a signal that arrives after the shell exits but before its output streams close (up to 15 s) won't kill grandchildren still in the process group. Fix: on non-Windows, always send `process.kill(-pid, 'SIGKILL')` and ignore ESRCH.
- **R3.** Only the hard-kill path is tested. Nothing exercises the signal path: sending SIGTERM or SIGINT should kill the tree and exit with 128 + the signal number. The repair notes say the Linux process group and signals weren't run locally. Fix: add a POSIX-only test that sends SIGTERM to the runtime, then asserts exit 143 and that the grandchild marker never appears.
- **R4.** Small doc and text gaps:
  - The signal exit codes (130, 143, 129, and 149 on Windows) aren't in the exit-code paragraph at `WORKFLOW.md:275-284`.
  - The `observation-failed` next action (`ci-wait.mjs:41`) still says "three times in a row", which is wrong for `--once`.
  - The `writeTaskFile` doc comment now sits above `replaceFile` instead (`plugin-runtime.mjs:387-395`).

## Other regression checks
- **Rename retry** (`plugin-runtime.mjs:396-404`): at most 21 attempts and about 2.1 s of synchronous waiting, and only on EPERM, EACCES or EBUSY. Exclusive writes still use a hard link and are never rewritten. `state.json` is always written by rename. No problem.
- **Windows process listing:** a fixed script at a fixed `System32` path, run through `-EncodedCommand`, with no request text. If the listing fails, the command counts as not running; that weakness is documented.
- **Signal handlers:** registered per command and removed on finish, so no listeners leak. Handlers run between event-loop turns, so they can't interrupt a synchronous file write.
- **m5 compatibility:** snapshot 1's `state.json` has no `active` or `abandoned` field and is handled.
- **m4:** `verify select` uses the same planner, so its `run` output is now in route order too. That only changes order, not which commands run.

## Not confirmed
- Snapshot 2's `npm run check` (pending). On snapshot 1 the one failure was the collector AC-13 `port_conflict`. Per decision 003 it can't count as passed if it recurs.
- The Linux process-group and signal paths, and `pwsh`; these need hosted CI.
- The `run-in-progress` notes in USER_WORKFLOWS.md, AUDIT.md and the test skill, and the "coordinator clause" the brief mentions. I didn't locate that clause.

Files re-reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-wait.test.mjs`
