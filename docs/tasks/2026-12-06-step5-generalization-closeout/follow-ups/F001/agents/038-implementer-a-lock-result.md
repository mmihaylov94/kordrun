The lock fix is in as plan.md specifies, and my scratch smoke check passes 26 of 26 on Windows. Only one process space can be tested there, so the Linux and macOS code paths have not run, apart from comparisons on hand-written values. I edited only the lock section of `tools/workflow/task-record.mjs`. `plugin-runtime.mjs` needed no change, and I touched no tests, docs or audit files. As instructed, I did not run the shared suites, so `tests/override-runtime.test.mjs` still checks the old messages and the age takeover until W-tests updates it.

## Diff summary (`tools/workflow/task-record.mjs`)
- **Imports (`:5-7`):** added `readlinkSync`, `uptime` and `isAbsolute` as named imports, so a test preload can patch `readFileSync`, `readlinkSync`, `hostname` and `uptime` with `syncBuiltinESMExports`. `STALE_LOCK_MINUTES` is removed, along with its export.
- **`taskWriteLockPath` (`:898`)** now goes through **`lockLocation` (`:911`)**. That returns the lock path, the label `<git-dir>/kordrun/locks/<name>.lock`, and a redactor that replaces every form of the git directory with `<git-dir>`. The redactor covers the message, `path` and `dest` of an error.
- **`lockProcessSpace()` (`:933`, exported):**
  - linux: `{platform, host, boot_id, pid_namespace}`, or null if either value is unavailable or the namespace does not match `pid:[digits]`.
  - win32 and darwin: `{platform, host, booted_at}`.
  - other platforms: null.
- **`sameProcessSpace(a, b)` (`:955`, exported):** follows the plan, with the 120-second tolerance.
- **Lock record:** schema 2, `{kind, schema_version: 2, task, pid, process_space, created_at, token}`. The host is now only inside `process_space`.
- **`readLock` (`:990`):** a non-regular, linked, oversized or unreadable lock file is now a `task-locked` refusal.
- **`judgeLock` (`:1008`):** the plan's decision table, with no file age anywhere.
  - Only ESRCH in the caller's own process space counts as stale.
  - Success or EPERM means held.
  - Everything else is uncertain.
- **`takeOverLock` (`:1025`):** the rename-and-compare takeover is unchanged.
- **`acquireLock` (`:1037`) and `withTaskLock` (`:1062`):** release still happens in `finally`, only while the lock is still ours, and nothing waits. Lock filesystem errors other than `task-locked` are redacted. Doc comments are updated.
- **CLI behaviour:** every refusal carries `ERR_KORDRUN_TASK_LOCKED`. The existing `lockedPrecondition` therefore prints exit 3 `task-locked` for all of them, including the invalid lock file that used to be a plain stderr error.

## Final message templates
In these, `<holder>` is `process <pid> since <created_at>`, or `process <pid>` without a valid timestamp, or `an unidentified process` without a valid PID. `<RECOVERY>` is:

`Retry when it has finished. If you are sure no Kordrun command is running on this task in any environment that shares this checkout (another terminal, WSL distribution, container or machine), remove <git-dir>/kordrun/locks/<name>.lock and retry.`

- **Held (live, or EPERM):** `Another Kordrun command is writing to task <task> (write lock held by <holder>); nothing was changed. <RECOVERY>`
- **Uncertain:** `Another Kordrun command may be writing to task <task> (write lock held by <holder>); nothing was changed. This command cannot check that holder: <reason>. <RECOVERY>`, where `<reason>` is one of:
  - `the lock record is not a JSON object (it may be malformed or partly written)`
  - `the lock record does not identify its process space (an older or malformed lock record)`
  - `this command cannot identify its own process space on this platform`
  - `it ran in another process space (another OS, WSL distribution, container, machine or boot), where this command cannot check its process`
  - `its process could not be checked (<CODE>)`
  - `the lock changed while this command was checking it`
- **Invalid file:** the uncertain template, with holder `an unidentified process` and reason `the lock path is not a small regular file (an invalid lock file)` or `the lock file cannot be read (an invalid lock file)`.
- **Stale note:** `a stale write lock of task <task> was taken over (its process <pid> has exited; checked in the same process space)`

## Deviations from plan.md
- **Raw `git rev-parse --git-dir` output** is redacted only when it is absolute, as it is in linked worktrees. The relative `.git` form never appears in filesystem messages, because the lock path is always absolute, and blindly replacing `.git` would mangle messages.
- **The redactor also cleans `error.path` and `error.dest`,** not just the message.
- **Untrusted lock content:** the PID is shown only if it is a positive safe integer, and `created_at` only if it is an ISO instant. Other lock-file text is never echoed.
- **The plan left the reason wording open;** the strings above are my choice. The "lock changed while checking" case covers a failed rename-and-compare, or losing the race to re-create the lock.

## Verification
- `node --check` passes for `task-record.mjs` and `plugin-runtime.mjs`.
- The smoke script is `C:\Users\mmiha\AppData\Local\Temp\claude\s\316602489812\scratchpad\lock-smoke.mjs`. It calls `withTaskLock` directly on temporary repositories and printed:
  - **Process-space checks, all PASS:** the `lockProcessSpace` shape on win32; `sameProcessSpace` for identical spaces, 120 s apart (same) and 121 s apart (different), different host or platform, null and non-integer input, the linux cases, and other platforms; `STALE_LOCK_MINUTES` removed.
  - **Free lock, all PASS:** acquired and released; the record is schema 2 with `process_space` and no top-level host.
  - **Refusals and takeover, all PASS:**
    - A held live lock is refused with its bytes unchanged.
    - A dead owner in the same space is taken over with the exact note, leaving no `.stale-` file.
    - A foreign space with a PID this process cannot see is refused. This is the R3-2 race.
    - A schema 1 lock with the same host and a dead PID is refused.
    - A malformed lock is refused, and the retry works once it is removed.
    - A live lock aged 11 minutes is refused.
    - A directory at the lock path is refused as an invalid lock file.
    - An EINVAL from the process check is uncertain, and EPERM counts as held.
  - **Linked worktree, all PASS:** the held and invalid-lock messages are `task-locked`, and none of the worktree root, shared git directory or main repository paths appear, in native, forward-slash or realpath form.
  - **Other filesystem error, PASS:** with the locks directory replaced by a file, the error is not `task-locked`, shows `<git-dir>`, and contains none of those paths.
  - Summary: 26 of 26 passed, exit 0.

## Not covered
- **Linux and macOS:** the linux branch of `lockProcessSpace` (reading `/proc`) has not run; W-tests' preloads or the coordinator's WSL probe would cover it.
- **CLI:** I checked the lock function directly, not through the CLI end to end.
