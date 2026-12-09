# D044 result: independent review of F001 snapshot 1 (W-reviewer)

Status: completed. Verbatim final report returned by runtime a41957c3dd5be2c52. Telemetry from the task notification:
365273 subagent tokens, 26 tool uses, 298889 ms.

---

I found no blockers or major issues in F001 snapshot 1. There are five minor findings and three nits, and my gate verdict is a conditional pass, depending on D043 and the hosted checks on the pushed head. I ran no checks, and I reviewed the current files rather than the `git diff` output.

## Blocker / Major
None.

## Minor

**m1. F1: a small window after recovering a stale lock can still admit two calls.**
- **Where:** `breakStaleLock` (`tools/workflow/verify-run.mjs:329-342`) moves the lock aside, looks at what it moved, and puts back a live lock with an exclusive link.
- **The window:** a fresh lock created by C is moved aside by a recoverer R that misjudged it. Before R puts it back, a third caller D creates its own lock. C may already have passed its last "do I still own the lock" check (`:528`), so C and D can both claim.
- **How likely:** it needs a lock left by a dead process plus at least three calls on the same task interleaving within milliseconds. With two callers the put-back succeeds and the worst case is a needless refusal. In normal use the coordinator issues one call at a time, so I accept it as a known limit.
- **Docs overstate it:** `plugin/docs/WORKFLOW.md:282-288` says "Admission is serialized per task" without mentioning the window.
- **Fix:**
  - Document the remaining window in WORKFLOW.md, AUDIT.md and the test skill.
  - Optionally close it later by serializing recoverers: create a `verify-run.lock.break` file exclusively first, then re-read the lock's token before moving it. While the stale lock exists nobody can create a new one, so the moved file is always the one judged stale.

**m2. F3: if the Windows process listing keeps failing, the task has no way out.**
- **Where:** `runInProgress` (`verify-run.mjs:235-251`) refuses with `run-status-unknown` whenever the status of an interrupted run's recorded command is unknown.
- **Why it's a dead end:** if the listing (Windows PowerShell `Get-CimInstance`) is blocked persistently, for example by a locked-down machine policy, every later `verify run` in that task is refused. That includes calls with different inputs, which would otherwise abandon the run, because the check comes before the scan.
- **Docs:** `WORKFLOW.md:280-282` and the test skill say "make sure it has ended, then retry", but a retry fails again for the same reason.
- **Correct per plan:** "unknown" is never treated as stopped, and no listing failure lets a second run start. Every caller treats only `=== true` as alive.
- **Fix:** document the recovery path: restore the listing, or use a documented, audited way to mark the run abandoned. A recorded override could be a follow-up.

**m3. `docs/CI.md:15-16` names a script that doesn't exist.**
- It says the Linux job runs "`release:check` and `release:pack`". There is no `release:check` script; my search found it only in that line.
- The two packaging steps are the plugin artifact build/verify (`scripts/plugin-package.mjs`) and the `release:pack` tarball check.
- **Fix:** correct the wording.

**m4. F7: the action SHAs and re-run behaviour need confirming.**
- **Pins:** the new pins are 40-character SHAs (`actions/upload-artifact@cf430e03…` labelled v7.0.2, `actions/download-artifact@9000827c…` labelled v8.0.2, `workflow-tools.yml:175` and `:218`). I couldn't check offline that they match those tags.
- **Re-runs:** whether "Re-run all jobs" can upload `windows-shard-N` again within the same run is untested. A name conflict would fail closed, not pass, but it would turn the documented port-race re-run into a failure.
- **Fix:**
  - Confirm the SHAs on the hosted run.
  - Consider `overwrite: true` on the upload step.

**m5. F2: the "passes repeatedly under higher concurrency" acceptance is not confirmed by me.**
- The claim logic in `tests/kordrun-fixtures.mjs:61-149` is sound: exclusive per-port claim files in 20000-29999, outside both operating systems' ephemeral ranges, confirmed by a bind. Stale claims are replaced under an exclusive `.reclaim` file and only while the file still holds the bytes judged stale. Claims are released at exit. The two copies in the collector suites now delegate to it with the same signature.
- I didn't read evidence 002/003 or see repeated runs. The hosted runs must show the port race gone.

## Nits
- **Test-only hold writes outside the task.** `plugin-runtime.mjs:687-696`: when `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` is set, the hold writes `<path>.<pid>.reached` to a path chosen by that variable. It is inert without the variable, can only pause (it cannot change what runs), and sits inside the lock (`verify-run.mjs:526`). Acceptable; a one-line note in AUDIT.md would make it visible.
- **Drive-relative PATH entries.** F6 uses `isAbsolute` (`process-runner.mjs:45`), which accepts a Windows entry like `\tools` that depends on the current drive. Harmless.
- **Possible leftover files.** If a process dies during admission, a `verify-run.lock` or `verify-run.lock.stale-*` file can stay in the task's evidence folder and be committed with the audit. It contains only a PID, a token and times, and nothing parses it as evidence.

## Confirmed correct
- **F1:**
  - **One lock covers everything:** the lock is created exclusively (`createTaskFile`, `wx`). It covers the fresh completed-evidence recheck (`:383-390`, `:485`), the run-in-progress and run-status checks, the scan and the claim.
  - **Second callers see the claim:** a new run's first `state.json` records `runner_pid`, and a resumed run's state write does too.
  - **Released on every path:** `try/finally` releases the lock (`:474-478`), removing it only while it still carries this call's token.
  - **Waiting:** a live holder makes a second call wait at most 60 s, then refuse.
  - **Test hold:** inert unless the variable is set, and inside the lock.
  - **Unchanged behaviour:** interrupted-run recovery and already-verified reuse work as before.
  - **New task-file helpers** (`plugin-runtime.mjs:428-461`) go through `taskFilePath`/`safe()`, which refuses link or junction path components and `..`. Creation is exclusive, so an existing link at the target fails.
- **F3:** `processAlive` returns `'unknown'` only on a failed listing for a process tree on Windows (`process-runner.mjs:216-218`). The runner and lock checks use plain PID checks, which return true or false. The refusal writes nothing beyond the transient lock.
- **F4, F5, F6:**
  - **F4:** the WSL skip also applies to the resolved target's directory (`process-runner.mjs:48-50`).
  - **F5:** the comment (`:25-27`) matches the recorded observation in agents/037 (stat and realpath throw EACCES on all 39 aliases, and lstat reports a link).
  - **F6:** relative PATH entries are skipped.
  - **Compatibility:** nothing previously accepted is now refused except the intended relative-PATH and WSL-target cases.
- **F7:**
  - **Names and triggers:** the required names are unchanged (`workflow-tools.yml:24`, `:187`), and so are the triggers and the concurrency group.
  - **Windows coverage:** validation runs in shard 4, and the shard assignment is also checked in `run`. Both packaging steps run on Windows shard 4, followed by `mark-packaging`.
  - **Linux:** `npm run check` includes `test:shards check`.
  - **The aggregate fails when it should:** the job result must be `success` (`:196-203`). Results are uploaded only after every step passed, with `if-no-files-found: error`. `aggregateProblems` (`scripts/test-shards.mjs:174-208`) rejects a missing or duplicate shard, a non-Windows platform, a file-list mismatch, a nonzero exit, missing or zero passing test counts, failed or cancelled tests, the validator or packaging status, and anything other than exactly-once coverage of `package.json`'s list.
  - **`if: always()` is the right choice:** on cancellation the aggregate still runs and fails at its first step, so it can never pass. `!cancelled()` would instead make it skipped, and GitHub branch protection treats a skipped required check as passing.
  - **Docs:** AGENTS.md:41-43 and the inventory note at CI.md:54 match the workflow, apart from m3.

## Not confirmed
- D043 results.
- Hosted results and the before/after timing comparison.
- The F2 repeated-run evidence.
- The F4 symlink test on a host that allows symlinks.
- The upstream identity of the action SHAs.

## Gate verdict
Pass, if all of these hold:
1. D043 on snapshot 1 (2b24998d…) passes:
   - `npm run check` on Windows;
   - the WSL Linux run of the process-runner, fixture and race suites;
   - `tests/verify-run-race.test.mjs`, with B refused and exactly one execution.
2. On the pushed head:
   - both required checks report success, and the run shows all four Windows shards ran;
   - the action pins resolve;
   - the timings are recorded against evidence/001;
   - the collector port race does not recur. If it does, F2 is not accepted.
3. m1 to m3 are fixed in the docs before delivery, or carried as explicit open items. m4 is confirmed on the hosted run.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\collector-lifecycle.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run-race.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\scripts\test-shards.mjs`
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
- `c:\Users\mmiha\Programming\kordrun\package.json`
- `c:\Users\mmiha\Programming\kordrun\docs\CI.md`
- `c:\Users\mmiha\Programming\kordrun\AGENTS.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
