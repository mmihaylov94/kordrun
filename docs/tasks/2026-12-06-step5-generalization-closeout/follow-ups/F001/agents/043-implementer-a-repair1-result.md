The takeover now goes through an exclusive claim file instead of rename-and-compare (F2), and the recovery text names the claim file and says how to find `<git-dir>` (F6b). `node --check` passes and my scratch smoke check passes 30 of 30. I changed only the lock section of `tools/workflow/task-record.mjs`, and did not run the shared suites.

## Diff summary (`tools/workflow/task-record.mjs`)
- **`lockedError` (`:976`):** the recovery sentence now also names the `.takeover` claim file and explains `<git-dir>`.
- **`takeOverLock` (`:1047`)** is rewritten:
  - It creates `<lock>.takeover` exclusively (`wx`) with `{kind: 'kordrun-task-write-lock-takeover', schema_version: 1, task, pid, process_space, created_at, token}`.
  - **If a claim already exists**, it refuses with `task-locked`, naming the stale lock's holder and the reason `another Kordrun command is taking over this lock`. If the claim path is not a small regular file (a directory or a link), the reason is `the takeover claim path is not a small regular file (an invalid claim file)`.
  - **Under the claim**, it re-reads the lock. It unlinks it only while the bytes still equal the text judged stale; otherwise it refuses with `the lock changed while this command was checking it`. Then it creates our lock with `wx`, and refuses as before if that fails.
  - **The claim is released in `finally`**, only while it still holds our bytes. The lock is never renamed away, so nothing has to be put back.
  - The stale note text is unchanged.
- **New helpers:** `currentLockText` (`:1028`) gives the current lock bytes, or null when the lock is absent or not a regular file. `refuseExisting` (`:1035`) is the shared "could not create" refusal.
- **`acquireLock` (`:1069`):** now delegates to `takeOverLock`. If the lock vanishes between the first create and the read, it tries one more exclusive create, never a loop.
- **Other:** the `linkSync` import is removed (no longer used), and the `withTaskLock` doc comment is updated. Other filesystem errors are still redacted as before.

## Final message templates
`<RECOVERY>` is now:

`Retry when it has finished. If you are sure no Kordrun command is running on this task in any environment that shares this checkout (another terminal, WSL distribution, container or machine), remove <git-dir>/kordrun/locks/<name>.lock (and <git-dir>/kordrun/locks/<name>.lock.takeover if it exists) and retry; <git-dir> is the output of git rev-parse --git-dir.`

- **Held:** `Another Kordrun command is writing to task <task> (write lock held by <holder>); nothing was changed. <RECOVERY>`
- **Uncertain or invalid:** `Another Kordrun command may be writing to task <task> (write lock held by <holder>); nothing was changed. This command cannot check that holder: <reason>. <RECOVERY>`
  - Reasons from D038 are unchanged.
  - New: `another Kordrun command is taking over this lock`, and `the takeover claim path is not a small regular file (an invalid claim file)`.
- **Stale note (unchanged):** `a stale write lock of task <task> was taken over (its process <pid> has exited; checked in the same process space)`

## Smoke output
`node <scratch>/lock-smoke.mjs tools/workflow/task-record.mjs <scratch>`. Every line was PASS:
- **Process space:** `lockProcessSpace` shape (win32); `sameProcessSpace` identical, 120 s apart, 121 s apart, host, platform, null handling, linux same, linux other boot or namespace, other platform never same; `STALE_LOCK_MINUTES` removed.
- **Free lock:** acquired and released; record is schema 2 with `process_space` and no top-level host.
- **Existing D038 cases:** held live; dead owner taken over (note unchanged); foreign space with an invisible PID; schema 1 with the same host and a dead PID; malformed; retry works after removal; aged live lock; directory at the lock path; EINVAL from the process check; EPERM counts as held.
- **New claim cases:**
  - An existing claim refuses, and the lock and claim bytes are both kept.
  - A successful takeover leaves no claim file.
  - A lock that changed between judgement and claim refuses: the new lock bytes are kept and no claim is left. The fake process check rewrote the lock right after reporting ESRCH.
  - A directory at the claim path refuses, and the lock is kept.
- **Redaction:** linked-worktree held and invalid-lock cases, and the other-filesystem-error case.
- Summary: 30/30 passed, exit 0.

Every refusal case now also asserts the `.takeover` label, `git rev-parse --git-dir`, "nothing was changed" and "Retry when it has finished".

## Limitation
A claim left by a killed claimant has no staleness rule, consistent with "no age takeover". Later stale-lock takeovers on that task are refused until someone removes the `.takeover` file, which the recovery text names. Normal acquisition while no lock exists is unaffected. A claimant killed after removing the stale lock leaves the lock free.
