# F001 evidence 002: live Windows/WSL probe on the D038 lock code (live processes, not a fixture)

Recorded by the coordinator on 2026-12-07.

- **Code:** the working tree's `tools/workflow/task-record.mjs` after D038 (sha256 prefix `90a768aa457267f0`), copied
  into a fresh disposable clone at `8a2146f` (`<scratch>/fixed`). Everything else is `8a2146f`.
- **Scripts and environment:** the same probe scripts and environment as evidence/001: Node v26.13.1 on both sides,
  and in WSL a process-scoped `safe.directory`.
- **What it exercises:** the module-level `withTaskLock` in real, concurrent Windows and WSL processes. The CLI path is
  probed separately on the final content.
- **Redaction:** host names are replaced by `<host>`, and nothing else is changed. The messages print no path apart
  from the `<git-dir>` label.

| # | Holder | Contender | Result |
|---|---|---|---|
| 4 | WSL, live, PID 362, held 05:39:42 to 05:39:57 | Windows, at 05:39:44 | **Refused:** `ERR_KORDRUN_TASK_LOCKED`, "may be writing … it ran in another process space …", with the `<git-dir>/kordrun/locks/f5806ae2ee8fb51642d82f0c.lock` recovery text. The holder released normally (its own lock), and a Windows retry afterwards entered with no takeover. This is the reported race, now fixed. |
| 6 | Windows, live, held 10 s | WSL | **Inconclusive, not counted.** The WSL contender entered with no takeover note (`staleLock: null`), which means the lock file was already gone. The WSL VM had been idle, and its start-up was not timed, so the contender most likely ran after the 10 s hold ended. Repeated as #8. |
| 8 | Windows, live, PID 1108, held 05:40:39.8 to 05:41:19.9 | WSL, from 05:40:40.28 to 05:40:40.73 | **Refused:** `ERR_KORDRUN_TASK_LOCKED`, "may be writing … another process space …", with the label only. The reverse direction is fixed. |
| 7 | WSL, live, PID 521, then `kill -9` | WSL, in the same instance | While it was live: refused, "is writing …". After the kill, the lock was left behind; a WSL contender took it over with `a stale write lock … was taken over (its process 521 has exited; checked in the same process space)` and left no `.stale-` file. Dead-owner recovery works on linux. |
| 9 | Windows, live, PID 4544, then `taskkill /F` | Windows | While it was live: refused. After the kill: taken over with the same stale note, leaving 0 files in the locks directory. Dead-owner recovery works on Windows. |

The lock record written in WSL (#4), with the host redacted:

```json
{"kind":"kordrun-task-write-lock","schema_version":2,"task":"docs/tasks/2026-12-07-lock-probe","pid":362,"process_space":{"platform":"linux","host":"<host>","boot_id":"9d01d9b6-a1e2-44bb-a147-9db9c58a4ea3","pid_namespace":"pid:[4026532215]"},"created_at":"2026-12-07T05:39:42.605Z","token":"8c3e90dd-b80d-4a47-adba-42fbec0e12ce"}
```

The WSL boot ID read during the reproduction (`0c77c294…`) differs from this one. The WSL VM stopped while idle
between the two runs and started again, which is the "another boot" case the process space is designed to catch.
