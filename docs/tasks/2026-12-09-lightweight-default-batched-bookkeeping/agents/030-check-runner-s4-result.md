# D030 result: Windows check runner, snapshot 4

Status: completed. Verbatim final report returned by runtime a39ceb39605385e8d. Telemetry from the task notification:
47854 subagent tokens, 13 tool uses, 1609400 ms.

---

The snapshot 4 check passed on this Windows host. `npm run check` exited 0 with 0 failures, and I changed no files.

**Fingerprint.** It was `016f597f78debc23e8492116bfdb77ee71c8579371ccff338e045457d0e25106` both before and after the run. That matches the value in the prompt, so no content changed.

**Environment.** Windows 11 Home 10.0.26300, Node v26.13.1, Git Bash (MINGW64) shell, run from `c:\Users\mmiha\Programming\kordrun`. The tool moved the foreground call to the background after the time limit. The check ran once and was not rerun. The full log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\check-s4.log`.

**Summary counts.**
- Tests 1987, suites 8
- Pass 1936, fail 0, cancelled 0, skipped 51, todo 0
- Duration 1589968 ms, about 26.5 minutes

**Compared with snapshot 3.** There is one more test (1987 against 1986) and one more skip (51 against 50). Pass is unchanged at 1936. The extra test is a skip: "creating a symbolic link is not permitted here (EPERM)". It is a symlink test that cannot build a link on this account, so it is probably the D028 regression test, but I did not confirm that.

**Failures.** There are none. No collector or kordrun lifecycle test failed, and the log has no `port_conflict` line, so there is no excerpt to report.

**Skipped tests (51).** Every skip is environmental to this host:
- 19: set `KORDRUN_DAYFLOW_CHECKOUT` to a Dayflow checkout path to run this opt-in read-only test.
- 14, plus 1 more: `pwsh` (PowerShell 7) is unavailable.
- 4: POSIX claim logic only; Windows has the single rename.
- 2: POSIX rename semantics; the Windows case is covered by R1-c.
- 6 symlink skips, from four reasons: needing privileges (EPERM) or being unable to build a file symlink or symlink loop, creating a symbolic link not permitted here (EPERM), and a file symlink unavailable for this Windows account.
- 1 each:
  - permission bits do not block reads on Windows
  - Windows executable bits do not model Unix modes
  - POSIX mode bits do not exist on Windows
  - POSIX file names are case-sensitive
  - Git Bash is installed at its default location, which `verify run` always finds (the criterion 24 shell-unavailable test)
  - POSIX signals, which is the R3 SIGTERM test

The R3 SIGTERM test has not run on any host yet. Only hosted Linux CI can run it. The coordinator's WSL Ubuntu run in `evidence/006-wsl-linux-reproduction.md` is a Linux run, so it may already cover it, but I did not read that file.

**Replay table, verbatim from the log:**
```
| path                   | route       | runtime_calls | other_shell_calls | gh_calls | file_writes | agent_calls | coordinator_tool_calls | worker_dispatches | records | record_calls | records_per_event | verification_invocations | command_executions | polls | internal_gh_calls |
| old                    | none        | 47            | 2                 | 17       | 45          | 7           | 118                    | 7                 | 28      | 28           | 1                 | 3                        | 2                  | 3     | 0                 |
| new                    | lightweight | 16            | 0                 | 1        | 16          | 2           | 35                     | 2                 | 15      | 6            | 1                 | 2                        | 2                  | 3     | 18                |
| control                | full        | 30            | 0                 | 1        | 30          | 7           | 68                     | 7                 | 29      | 15           | 1                 | 2                        | 2                  | 3     | 18                |
| new (already verified) | lightweight | 1             | -                 | -        | -           | -           | -                      | -                 | -       | -            | -                 | 1                        | 0                  | -     | -                 |
```
These match the earlier runs.

---

Coordinator note: the R3 SIGTERM test did run and pass on Linux in the coordinator's WSL Ubuntu run
(evidence/006-wsl-linux-reproduction.md, "ok 13 - verify run: SIGTERM to the runtime kills the command tree and exits
143 (repair R3)"). The hosted Linux check remains required.
