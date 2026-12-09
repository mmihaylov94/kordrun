The final-snapshot check passed on snapshot 3: `npm run check` exited 0 with 0 failures, and I changed no files.

**Fingerprint.** It was `a6a62a67b36b3e99059dc6c5466223b00a8659ac026ad22732800d919a05b1d5` both before and after the run. That matches the value in the prompt, so no content changed.

**Environment.**
- Windows 11 Home 10.0.26300
- Node v26.13.1
- Git Bash (MINGW64) shell, run from `c:\Users\mmiha\Programming\kordrun`
- The repository is unconfigured.

**Command.** `npm run check` ran once. The foreground call was moved to the background by the tool after 180 s, and it was not rerun. Output went to `<scratchpad>/check-s3.log`.

**Summary counts.**
- Tests 1986, suites 8
- Pass 1936, fail 0, cancelled 0, skipped 50, todo 0
- Duration 1722760.6 ms, about 28.7 minutes

**Failures.** There are none. No collector or kordrun lifecycle test failed, and the log has no `port_conflict` line, so there is no excerpt to report.

**Skipped tests (50).** Every skip is environmental to this Windows host:
- 19: set `KORDRUN_DAYFLOW_CHECKOUT` to a Dayflow checkout path to run this opt-in read-only test.
- 14: PowerShell 7 (`pwsh`) is unavailable.
- 1 more: `pwsh` unavailable locally.
- 4: POSIX claim logic only; Windows has the single rename.
- 2: POSIX rename semantics; the Windows case is covered by R1-c.
- 5 symlink skips, from three EPERM reasons: file or directory symlinks need privileges on this account, and a symlink loop cannot be built.
- 1: permission bits do not block reads on Windows.
- 1: Windows filesystem executable bits do not model Unix modes.
- 1: POSIX mode bits do not exist on Windows.
- 1: POSIX file names are case-sensitive; Windows is covered above.
- 1: Git Bash is installed at its default location, which `verify run` always finds. This is the criterion 24 shell-unavailable test.
- 1: POSIX signals; Windows ends a process on SIGTERM without running its handlers. This is the new R3 test. It has not run anywhere yet, so only hosted Linux CI can exercise it.

**Replay table, verbatim from the log:**
```
| path                   | route       | runtime_calls | other_shell_calls | gh_calls | file_writes | agent_calls | coordinator_tool_calls | worker_dispatches | records | record_calls | records_per_event | verification_invocations | command_executions | polls | internal_gh_calls |
| old                    | none        | 47            | 2                 | 17       | 45          | 7           | 118                    | 7                 | 28      | 28           | 1                 | 3                        | 2                  | 3     | 0                 |
| new                    | lightweight | 16            | 0                 | 1        | 16          | 2           | 35                     | 2                 | 15      | 6            | 1                 | 2                        | 2                  | 3     | 18                |
| control                | full        | 30            | 0                 | 1        | 30          | 7           | 68                     | 7                 | 29      | 15           | 1                 | 2                        | 2                  | 3     | 18                |
| new (already verified) | lightweight | 1             | -                 | -        | -           | -           | -                      | -                 | -       | -            | -                 | 1                        | 0                  | -     | -                 |
```
These match the earlier runs.

Live Dayflow collector processes were running on the host during the check, as in earlier runs. Nothing in the log points to interference.
