# F001 evidence 001: reproduction before the fix (live Windows/WSL probe, not a fixture)

Recorded by the coordinator on 2026-12-07 before any code change.

## Subject

- Code: Kordrun commit `8a2146f38c8dc99ca77a864fff52e9efa4206ecf` (PR #10 head), content fingerprint
  `bbde9830c5b70a3b594f43d45c51a24554ad9f82155b65157abdb803a646b824`.
- Disposable checkout: a `git clone --no-hardlinks` of the working repository, checked out at that commit under the
  session scratch directory (shown below as `<scratch>`). The main checkout and the installed plugin were not used.
- Windows: Node v26.13.1, win32. WSL: the default distribution, Node v26.13.1 (mise install, called by absolute path),
  linux. Both report the same host name. WSL ran `git` with a process-scoped `safe.directory` (environment
  `GIT_CONFIG_COUNT`); no global git configuration was changed.
- Probe scripts (scratch, not committed): `holder.mjs` imports the checkout's own `tools/workflow/task-record.mjs`,
  enters `withTaskLock` for task `docs/tasks/2026-12-07-lock-probe`, writes a signal file and blocks inside the lock
  for the given time. `contender.mjs` calls `withTaskLock` on the same task and prints whether it entered or was refused.

## Case 1: live WSL holder, Windows contender (the reported race, R3-2)

The holder ran in WSL for 20 s, then the Windows contender ran after the signal file appeared.

```text
signal   {"acquired_at":"2026-12-07T05:30:50.226Z","pid":302,"platform":"linux"}
win32    {"event":"contender-entered","platform":"win32","staleLock":"a stale write lock of task docs/tasks/2026-12-07-lock-probe was taken over (its process 302 is no longer running on this host; process 302)"}
linux    {"event":"holder-acquired","pid":302,"platform":"linux","lock_basename":"f5806ae2ee8fb51642d82f0c.lock"}
linux    {"event":"holder-released","at":"2026-12-07T05:31:10.297Z","staleLock":null}
```

Result: **reproduced.** The Windows writer entered at about 05:30:51 while the WSL holder kept the lock until
05:31:10. `staleReason` compared the host name (equal) and `process.kill(302, 0)` returned `ESRCH` on Windows, because
PID 302 lives in the WSL PID namespace. The holder's release also found its lock gone (the contender had replaced and
released it), so neither side noticed.

## Case 2: linked worktree, held lock (R3-3)

`git worktree add ../wt` from the disposable clone; a live Windows holder in `wt`, then a Windows contender in `wt`:

```text
{"event":"contender-refused","platform":"win32","code":"ERR_KORDRUN_TASK_LOCKED","message":"Another Kordrun command is writing to task docs/tasks/2026-12-07-lock-probe (write lock held by process 5676 since 2026-12-07T05:31:22.393Z); nothing was changed. Retry when it has finished. If no Kordrun command is running on this task, the lock is stale: it is taken over automatically once its process has exited on this host or after 10 minutes, or remove <scratch>\\clone\\.git\\worktrees\\wt\\kordrun\\locks\\f5806ae2ee8fb51642d82f0c.lock yourself."}
```

Result: **reproduced.** The message carries the absolute shared git directory of the main clone. The CLI's
`scrubRoot` replaces only the linked worktree's own root (`<scratch>\wt`), which this path does not contain. In the
original output `<scratch>` was the absolute user-profile path; it is replaced here so this evidence holds no machine
value.

## Case 3: linked worktree, invalid lock file (R3-3)

A directory was created at the lock path in `clone/.git/worktrees/wt/kordrun/locks/`, then the contender ran:

```text
{"event":"contender-refused","platform":"win32","code":null,"message":"The task write lock <scratch>\\clone\\.git\\worktrees\\wt\\kordrun\\locks\\f5806ae2ee8fb51642d82f0c.lock is not a small regular file; inspect and remove it."}
```

Result: **reproduced.** It is a plain error (no `task-locked` code), so the CLI prints it as an unscrubbed stderr
failure, and the absolute path appears again.

## Case 4: timeout takeover (by reading the code and the existing test)

`staleReason` also takes over any lock older than `STALE_LOCK_MINUTES` (10), whether or not its owner is alive. The
existing test OV-24 (`tests/override-runtime.test.mjs`, "A live holder older than the age bound") asserts that a lock
held by the live test runner, aged 11 minutes, is taken over. This is the case where "a timeout alone lets a second
writer enter". No separate live probe was needed: the test is the deterministic reproduction.
