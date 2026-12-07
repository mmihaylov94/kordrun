D038, W-impl-a (resumed): follow-up F001 of the step 5 task fixes the task write lock's takeover rule and redacts its diagnostics.

Parent task: docs/tasks/2026-12-06-step5-generalization-closeout. Round: follow-ups/F001. Read these first:
- follow-ups/F001/prompt.md (the owner's request)
- follow-ups/F001/plan.md (the settled design and acceptance; implement exactly this interface)
- follow-ups/F001/decisions.md (F-D1 to F-D4)
- follow-ups/F001/evidence/001-reproduction.md (the live reproduction on 8a2146f)

Changed facts since your D032 work:
- The owner reproduced R3-2 live. A WSL holder (PID 302) held the lock, and a Windows writer took it over because the
  host names matched and `process.kill` returned ESRCH.
- R3-3 was reproduced in a linked worktree, for both the held lock and a directory at the lock path. The absolute
  shared `.git/worktrees/...` path is printed, and the invalid-lock case is not even `task-locked`.
- The owner also rules out any takeover by age alone.

Assignment. You own `tools/workflow/task-record.mjs` (the lock section: `taskWriteLockPath` through `withTaskLock`, the
exports and `STALE_LOCK_MINUTES`). You may also change `tools/workflow/plugin-runtime.mjs`, but only its lock error
output (`lockedPrecondition` and the callers that map TASK_LOCKED), if that is needed.
- Lock schema_version 2 with `process_space`. Export `lockProcessSpace()` and `sameProcessSpace(a, b)`, exactly as
  plan.md specifies:
  - linux: `boot_id` and `pid_namespace`;
  - win32 and darwin: `booted_at` with 120 s tolerance;
  - otherwise `null`.
  - Use named imports from `node:fs` and `node:os` (`readFileSync`, `readlinkSync`, `hostname`, `uptime`), so a test
    preload can patch them with `syncBuiltinESMExports`.
- The decision table in plan.md:
  - No age rule; remove `STALE_LOCK_MINUTES`.
  - Only ESRCH in the same space is stale. EPERM, success and other errors mean held or uncertain.
  - Keep the takeover's rename-and-compare.
  - Stale note:
    `a stale write lock of task <task> was taken over (its process <pid> has exited; checked in the same process space)`.
- Every lock refusal is `ERR_KORDRUN_TASK_LOCKED`, an exit 3 `task-locked` precondition through the CLI, including the
  invalid lock file (non-regular, a link, too big, or unreadable). The message names the lock only as
  `<git-dir>/kordrun/locks/<name>.lock` and has the plan's recovery text. It never includes a host name, the absolute
  lock path, the git directory or the checkout root.
- Other filesystem errors on the lock replace every form of the git directory in their message with `<git-dir>`:
  native, forward-slash, realpath and the raw `git rev-parse --git-dir` output.
- Keep the release in `finally` (only while the lock is still ours) and the hook-never-waits behaviour.
- Update the doc comments. Do not edit tests, docs or the task audit; W-tests (test files) and W-docs (docs) run in
  parallel.

Verification: syntax-check your files and run a quick local smoke check of your own, for example a scratch script
under the session scratch directory. Do not run the shared test suites; W-tests is the sole runner after the join.
`tests/override-runtime.test.mjs` currently asserts the old messages and the age takeover; W-tests is updating it.

Report: the diff summary, the exact final message templates (held, uncertain, invalid file, stale note), any deviation
from plan.md with the reason, and your smoke-check output.
