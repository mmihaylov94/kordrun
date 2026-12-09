# D043 result: checks on F001 snapshot 1 (W-tests)

Status: completed (scope cut after the user's message 002; the Linux run was stopped). Verbatim final report returned by
runtime a39ceb39605385e8d. Telemetry from the task notification: 115061 subagent tokens, 36 tool uses, 3666008 ms.

---

Snapshot 1 passes `npm run check` on Windows. The port suites failed one of three default-concurrency runs, and I ran no Linux check. The fingerprint is `2b24998dff8b6c2e6bd8715a16efbe657e9d4c26cfbfffa477dda7587e0ebbca` before and after, matching the expected value, so no content changed. Nothing was edited.

**Environment:** Windows 11 Home 10.0.26300, Node v26.13.1, Git Bash shell, run from `c:\Users\mmiha\Programming\kordrun`.

**Scope cut.** The cut arrived after step 3 had already finished all four of its runs, so those four runs are reported below and nothing was skipped there. I stopped the step 4 WSL run before it produced any result. Its Node was v22.23.5, and it was killed about 96 s in, so there is no Linux result. The WSL copy also printed a different fingerprint (`7873f44a...`). I did not investigate that, and no conclusion should rest on it.

**Step 2: `npm run check`, once on Windows.** Exit 0, 1794 s.
- Tests 1994, suites 8, pass 1942, fail 0, cancelled 0, skipped 52, todo 0.
- Nothing failed, and `port_conflict` appears nowhere in the log. The log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\f001-s1-check.log`.
- Skips are the same environmental set as snapshot 4:
  - 19 opt-in Dayflow checkout tests (`KORDRUN_DAYFLOW_CHECKOUT` not set).
  - 15 `pwsh` unavailable.
  - 4 POSIX claim logic only.
  - 2 POSIX rename semantics.
  - 7 symlink skips from EPERM.
  - 1 each for Windows permission bits, executable bits, POSIX mode bits and POSIX file-name case.
  - 1 for the shell-unavailable test (Git Bash is at its default location).
  - 1 for the SIGTERM test (R3), which still has not run on any host.
- The two new F001 tests, in `tests/verify-run-race.test.mjs`, passed within this run.

**Replay table, verbatim:**
```
| path                   | route       | runtime_calls | other_shell_calls | gh_calls | file_writes | agent_calls | coordinator_tool_calls | worker_dispatches | records | record_calls | records_per_event | verification_invocations | command_executions | polls | internal_gh_calls |
| old                    | none        | 47            | 2                 | 17       | 45          | 7           | 118                    | 7                 | 28      | 28           | 1                 | 3                        | 2                  | 3     | 0                 |
| new                    | lightweight | 16            | 0                 | 1        | 16          | 2           | 35                     | 2                 | 15      | 6            | 1                 | 2                        | 2                  | 3     | 18                |
| control                | full        | 30            | 0                 | 1        | 30          | 7           | 68                     | 7                 | 29      | 15           | 1                 | 2                        | 2                  | 3     | 18                |
| new (already verified) | lightweight | 1             | -                 | -        | -           | -           | -                      | -                 | -       | -            | -                 | 1                        | 0                  | -     | -                 |
```

**Step 3: the port suites.**
- `compare.sh` does not exist in the scratchpad. I used the 14-file `FILES=` list from `ports-compare.sh` instead, so please confirm that is the intended list.
- Each run was `node --test <14 files>` from the repository root.
- Run output is in `f001-ports-default1.txt`, `-default2.txt`, `-default3.txt` and `-conc8.txt` in the same scratchpad folder.

| Run | Exit | Time | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- | --- | --- |
| default 1 | 1 | 399 s | 361 | 358 | 1 | 2 |
| default 2 | 0 | 410 s | 361 | 359 | 0 | 2 |
| default 3 | 0 | 411 s | 361 | 359 | 0 | 2 |
| `--test-concurrency=8` | 0 | 408 s | 361 | 359 | 0 | 2 |

The two skips are the same in every run: the real Windows lifecycle test (`DAYFLOW_REAL_LIFECYCLE=1`) and the real Claude check (`DAYFLOW_REAL_CLAUDE=1`).

**The one failure, in default 1:** the `kordrun CLI lifecycle` suite, test `AC-07: a repeated init reports unchanged, changes no hash and keeps the same collector process` (24.8 s). Verbatim excerpt:
```
TypeError [Error]: Cannot read properties of null (reading 'instance_id')
    at TestContext.<anonymous> (file:///C:/Users/mmiha/Programming/kordrun/tests/kordrun-cli.test.mjs:126:39)
```
- Line 126 is `assert.equal((await world.health()).instance_id, health.instance_id)`, the last check of the test. All earlier assertions passed, including that the repeated init reported `unchanged`. `world.health()` then returned null, meaning the collector gave no health answer.
- It is not an address-in-use or port-claim failure. The log has no `EADDRINUSE`, "address already in use" or `port_conflict` text. It is closest to a /health no-answer (null result), not a timeout error message.
- I did not rerun it. It passed in the other three runs, including at concurrency 8, but I did not investigate why it failed in the first.
- Collector-lifecycle failures on this host were previously attributed to the `freePort()` race. That race is what F2 addresses, but nothing here shows whether this failure is the same issue.
