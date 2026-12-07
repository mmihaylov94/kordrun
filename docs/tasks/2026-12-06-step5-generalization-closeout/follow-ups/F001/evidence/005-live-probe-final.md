# F001 evidence 005: live Windows/WSL probes on the final content S2 (live processes, not fixtures)

Recorded by the coordinator on 2026-12-07, after the full checks on S2 (evidence/006).

- **Content.** S2 is fingerprint `e6a34bf012d64d7c39d203052b2974e5c80d2dad46d6c57a620520abd37a2d87`, the same before and
  after the probes; manifest in evidence/004-content.json.
  - The module probes used the final `tools/workflow/task-record.mjs` (sha256 prefix `50c1d3f61418c29a`), copied into
    the disposable clone `<scratch>/fixed`, which is otherwise `8a2146f`.
  - The CLI probe ran the working tree's `tools/workflow/plugin-runtime.mjs` (S2) against a fixture project built with
    S2's own test fixtures under `<scratch>`.
- **Environment.** Windows used Node v26.13.1 (win32). WSL2, the default distribution, used Node v26.13.1, with
  `safe.directory` set only for the process. Host names are shown as `<host>`. No message prints a path apart from the
  `<git-dir>` label.
- **Scope.** The scripts are not committed. The CLI probe's override and resume are the real `runtime` commands; the
  holders call `withTaskLock` directly and block inside it.

## Module level (`withTaskLock`, real concurrent processes)

| # | Holder | Contender | Result |
|---|---|---|---|
| P1 | WSL, live (PID 313), held 06:48:41.5 to 06:49:11.6 | Windows, at 06:48:41 | **Refused**, `ERR_KORDRUN_TASK_LOCKED`: "may be writing … cannot check that holder: it ran in another process space …". The recovery names `<git-dir>/kordrun/locks/f5806ae2ee8fb51642d82f0c.lock`, its `.lock.takeover` claim and `git rev-parse --git-dir`. The holder released its own lock, and a Windows retry then entered with no takeover. **This is the reported race, fixed.** |
| P2 | Windows, live (PID 3228), held 06:49:12.2 to 06:49:52.3 | WSL, from 06:49:12.59 to 06:49:12.78 | **Refused**, same reason. The reverse direction is fixed. |
| P3 | WSL, live (PID 409), then `kill -9` | WSL, in the same instance | While the holder was live: refused, "is writing …". After the kill: taken over with `a stale write lock … was taken over (its process 409 has exited; checked in the same process space)`. Linux dead-owner recovery works. |
| P4 | Windows, live (PID 3228, reused by the OS), then `taskkill /F` | Windows | While the holder was live: refused. After the kill: taken over with the same note, and the locks directory was then empty (no claim or `.stale-` file). Windows dead-owner recovery works. |

## CLI level (`runtime override` and `resume`, fixture project with a linked worktree)

The probe searched every CLI output and every file under both task directories for 26 spellings of the fixture's
absolute paths, plus the real host name. The spellings covered native, forward-slash, lower-case drive, realpath and
`/mnt/c` forms of the fixture directory, the checkout, the linked worktree, the shared `.git` and the scratch
directory.

| Case | Result |
|---|---|
| A: WSL holder (PID 311) holds the main-worktree task lock; Windows `override` | Exit 3 `task-locked` ("another process space"). 0 leaks in the output, task files unchanged, and the lock still owned by the WSL PID with linux `process_space`. After the holder released: `override` exit 0 (recorded), `resume` `unchanged` (the audit verifies), 0 leaks in task files. |
| B: live Windows holder in the linked worktree, whose lock lives in the shared git directory outside the checkout; Windows `resume` after a committed configuration change | Exit 3 `task-locked`, with the `<git-dir>/kordrun/locks/dcca2c1f6c24f3dafd9f1d0e.lock` label, 0 leaks, task files unchanged. After release, `resume` appended; 0 leaks in task files. |
| C: a directory at the linked worktree's lock path; Windows `override` | Exit 3 `task-locked` ("the lock path is not a small regular file (an invalid lock file)"), with the label, 0 leaks, task files unchanged. After the directory was removed: `override` exit 0; 0 leaks in task files. |

Summary line: `{"path_forms_checked":26,"failures":0}`. The same CLI probe also passed on S1 (before repair round 1),
again with 0 failures.

## Not covered live

- WSL1 and Windows containers (documented known limits, contract §15).
- A WSL holder inside a Windows-created linked worktree. Its `.git` file holds a Windows path that WSL git cannot
  resolve, so case B used a Windows holder.
