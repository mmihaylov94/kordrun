# F001 plan: task write lock takeover and lock diagnostics

## Requested delta

1. **Liveness takeover (R3-2).** A held lock is reclaimed by a process check only when the caller can show that it
   shares the owner's process space. A matching host name is not enough.
2. **No age-only takeover.** A timeout alone never lets a second writer in.
3. **Uncertain ownership.** Older (schema 1), malformed, partly written, foreign-space or unverifiable locks return
   `task-locked` with a safe recovery instruction.
4. **Redaction (R3-3, R3-4).** Held-lock and invalid-lock diagnostics use the label
   `<git-dir>/kordrun/locks/<name>.lock`. No absolute checkout path or shared git directory appears in CLI output or
   recorded evidence, linked worktrees included.

Evidence of the race before the fix: [evidence/001-reproduction.md](evidence/001-reproduction.md).

## Settled design (decisions.md F-D1 to F-D4)

- **Lock record, schema_version 2:**
  `{ kind: 'kordrun-task-write-lock', schema_version: 2, task, pid, process_space, created_at, token }`.
- **`process_space`** comes from an exported `lockProcessSpace()` in `tools/workflow/task-record.mjs`:
  - **linux:** `{ platform, host, boot_id, pid_namespace }`. `boot_id` is read with `fs.readFileSync` from
    `/proc/sys/kernel/random/boot_id` (trimmed). `pid_namespace` is read with `fs.readlinkSync('/proc/self/ns/pid')`
    and must match `pid:[digits]`. The result is `null` if either value is unavailable.
  - **win32 and darwin:** `{ platform, host, booted_at }`. `booted_at` is
    `Math.round(Date.now() / 1000 - os.uptime())`, the boot instant in seconds.
  - **Other platforms:** `null`.
  - The host comes from `os.hostname()`. Imports stay as namespace-safe named imports from `node:fs` and `node:os`, so a
    test preload can patch them with `syncBuiltinESMExports`.
- **Same process space** (`sameProcessSpace(a, b)`): both are objects and `platform` and `host` are equal. On linux
  `boot_id` and `pid_namespace` must also be equal. On win32 and darwin the two `booted_at` values, both finite
  integers, must differ by no more than 120 s.
- **Decision for an existing lock**, using no file age at all:
  - The file is not a small regular file: `task-locked` (invalid lock file).
  - The text is not JSON, or not an object: `task-locked` (malformed or partly written).
  - The schema is not 2, `process_space` is missing or null, or the PID is not a positive safe integer: `task-locked`
    (an older or malformed record that does not identify its process space).
  - The caller's own `lockProcessSpace()` is null: `task-locked`.
  - The spaces differ: `task-locked` (the owner ran in another process space, such as another OS, WSL distribution,
    container, machine or boot).
  - Same space and `process.kill(pid, 0)`:
    - **succeeds or EPERM:** held, `task-locked`.
    - **ESRCH:** stale. It is taken over once, using the existing rename and compare. The note is
      `a stale write lock of task <task> was taken over (its process <pid> has exited; checked in the same process space)`.
    - **any other error:** treated as uncertain, `task-locked`.
- **`task-locked` message.** It is the existing error code `ERR_KORDRUN_TASK_LOCKED` with an exit 3
  `kordrun-precondition`, and it always contains:
  - the task path, the holder (the PID and `created_at` when known) and "nothing was changed";
  - when the holder is not confirmed alive, a short reason why this command cannot check it;
  - the recovery: retry when it has finished; if you are sure no Kordrun command is running on this task in any
    environment that shares this checkout (another terminal, WSL distribution, container or machine), remove
    `<git-dir>/kordrun/locks/<name>.lock` and retry.
  - It never includes a host name, the absolute lock path, the git directory or the checkout root.
- **Other filesystem errors** on the lock (mkdir, create, read or rename) keep their meaning, but every form of the
  git directory in their message is replaced with `<git-dir>`.
- `STALE_LOCK_MINUTES` is removed.

## Ownership and sequence

| Worker | Files | Work |
|---|---|---|
| W-impl-a (resume) | `tools/workflow/task-record.mjs` (lock section), `tools/workflow/plugin-runtime.mjs` (lock error output only, if needed) | Implement the design; run scoped tests only on its own files |
| W-tests (resume), in parallel | `tests/override-runtime.test.mjs` (OV-23, OV-24, new OV-25 to OV-27); a shared helper in `tests/step5-fixtures.mjs` only if needed | Write the regressions to the settled interface. Show they fail on the disposable clone at `8a2146f` (copy the test file there, run it, do not commit) |
| Join | | After both writers finish, W-tests is the sole runner of the scoped tests on the integrated content |
| W-reviewer (resume) | read-only | Independent review of the diff, regressions and dispositions |
| W-docs (resume) | contract §15 lock bullet; plugin/docs/WORKFLOW.md; plugin/docs/AUDIT.md; VALIDATION_CASES.md (OV-24 to OV-27); roadmap known-limit wording | Apply from the final behaviour |
| Coordinator | | Live Windows/WSL probe on the fixed code (a disposable clone); full `npm run check` on Windows and WSL on stable content; audit; push; CI; PR body |

## Acceptance (regressions)

- **OV-25, foreign space with an invisible PID.** A lock in the same host but a different process space, held by a PID
  the caller sees as gone:
  - The second writer gets exit 3 `task-locked`.
  - The first writer keeps ownership: the lock bytes are unchanged, or a real holder finishes and releases normally.
  - The audit verifies, and nothing in the task changes.
  - Prefer a real concurrent holder: use the race harness with a preload that fakes the holder's process space, and a
    contender preload that makes `process.kill` report ESRCH. Also cover a schema 1 lock with the same host name and a
    dead PID, which is the exact old shape.
- **OV-24 (updated).** A held live lock is still refused.
  - A dead owner in the caller's own process space is taken over and reported, and the audit verifies.
  - An aged lock with a live or unverifiable owner is refused: no age takeover.
  - A malformed or partly written lock is refused with the recovery text, and removing the file lets the retry work.
- **OV-26, linked-worktree redaction.** In a linked worktree, a held lock and an invalid lock file (a directory at the
  lock path) each give exit 3 `task-locked`, with `<git-dir>/kordrun/locks/<name>.lock` in the message.
  - Neither the worktree root nor the shared git directory appears in stdout, stderr or any task file, in all forms:
    native, forward-slash and realpath.
  - Covers both the override and the resume commands.
- **OV-27, unit-level checks.** `sameProcessSpace` and `lockProcessSpace` shape for the current platform, including the
  120 s tolerance boundary and null handling.

## Checks

- **Scoped:** `node --test tests/override-runtime.test.mjs`, plus any test that imports `STALE_LOCK_MINUTES` or the
  lock helpers.
- **Full:** `npm run check` on Windows and WSL Linux on the stable snapshot.
- **Hosted:** both required checks on the final PR head.
