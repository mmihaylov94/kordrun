D039, W-tests (resumed): follow-up F001 of the step 5 task needs regressions for the lock takeover fix and lock diagnostic redaction, written before the fix lands.

Parent task: docs/tasks/2026-12-06-step5-generalization-closeout. Round: follow-ups/F001. Read these first:
- follow-ups/F001/prompt.md (the owner's request)
- follow-ups/F001/plan.md (the settled interface and the acceptance cases OV-24 to OV-27)
- follow-ups/F001/decisions.md
- follow-ups/F001/evidence/001-reproduction.md (the live repro on 8a2146f: WSL holder, Windows contender entered;
  linked-worktree path leak)

W-impl-a is implementing plan.md in `tools/workflow/task-record.mjs` in parallel. Write your tests to the plan's
interface, not to its code.

You own `tests/override-runtime.test.mjs`, plus `tests/step5-fixtures.mjs` only for a helper you really need (for
example creating a linked worktree of a fixture project). Do not touch production code, docs or the task audit.

Assignment:
1. **OV-25, the deterministic regression for the reported race.**
   - The case: a lock with the same host name whose owner's PID the caller cannot see.
   - Prefer a real concurrent holder. Use the existing `race()` / `SECOND_WRITER` harness with:
     - a first-writer preload that fakes the holder's process space (linux: patch `fs.readFileSync` for
       `/proc/sys/kernel/random/boot_id`; win32/darwin: shift `os.uptime` by more than 120 s; both via
       `syncBuiltinESMExports`);
     - a second-writer preload that makes `process.kill(holderPid, 0)` throw ESRCH.
   - Assert all of these:
     - the second writer exits 3 `task-locked` with nothing changed;
     - the first writer completes and owns the records and evidence;
     - the lock is released;
     - the audit verifies (resume `unchanged`, `report` exits 0).
   - Also cover the exact old shape: a schema 1 lock `{host: hostname(), pid: <dead pid>}` is refused, and its bytes are
     kept.
   - These must fail on the old code: there the second writer enters or takes the lock over.
2. **OV-24 (update).**
   - A live holder is still refused.
   - A dead owner in the caller's own process space is taken over, and the new stale note is reported. Build that lock
     with the exported `lockProcessSpace()` and a dead PID.
   - Remove the age-takeover expectation. An 11-minute-old lock held by a live or unverifiable owner must be refused.
   - A malformed or partly written lock (empty or non-JSON) is refused with the recovery text; deleting the file lets
     the retry succeed.
   - Keep the other existing checks.
3. **OV-26, linked worktree.**
   - Set up a fixture project with `git worktree add`, and a task there that resume and override can write.
   - Case A: a held lock (live holder, for example the test runner's PID with its real process space).
   - Case B: a directory at the lock path.
   - Each case, for override and for resume: exit 3 `task-locked`, with `<git-dir>/kordrun/locks/<24hex>.lock` in the
     message.
   - Neither the worktree root nor the shared git directory appears in stdout or stderr, nor in any file under the task
     directory, in every form: native, forward-slash, realpath and lower-case drive.
4. **OV-27, unit checks.**
   - `lockProcessSpace()` shape on the current platform.
   - `sameProcessSpace`: equal, platform differs, host differs, boot_id or pid_namespace differs, `booted_at` at 120 s
     and at 121 s, and null or missing values.
5. Update OV-23's `expectLocked` and any other assertions on the old message wording only where the plan changes them.
   Keep "task-locked", "nothing was changed" and the task path. Do not weaken them.
6. **Before the fix:**
   - Prove the new tests fail on the old code. Copy your test file (and changed fixtures) into the disposable clone at
     `8a2146f`: `C:\Users\mmiha\AppData\Local\Temp\claude\s\316602489812\scratchpad\f001\clone`. It has a linked
     worktree `..\wt` used by the coordinator's probe; leave that alone.
   - Run it there and report which tests fail and why. A missing export failing at import time is expected; also show
     the race test failing on behaviour, for example with a local stub of the missing exports in the clone only.
7. **After the join:** the coordinator will tell you when W-impl-a's code is integrated. Then run
   `node --test tests/override-runtime.test.mjs` and any other test that references the lock or `STALE_LOCK_MINUTES` in
   this repository, as the sole runner, and report the results.

Report: the diff summary, the list of tests with what each proves, the before-fix failures, and the after-join results.
