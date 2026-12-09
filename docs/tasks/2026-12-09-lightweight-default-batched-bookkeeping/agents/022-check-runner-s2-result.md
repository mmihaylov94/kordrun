`npm run check` on snapshot 2 exited 1: 1984 tests, 1934 pass, 1 fail, 49 skipped. The failure is a different collector-lifecycle test from last time, with the same port-conflict signature. I did not rerun anything and edited nothing.

## Environment
- **Environment:** Windows 11 (MINGW64 shell), Node v26.13.1.
- **Where:** repository root `C:\Users\mmiha\Programming\kordrun`.
- **Fingerprint before:** `dd64f5a653cf7d4c235d60fd3709651539ab0a6297ec4b73a1143747f39b3329`, which matches the prompt.
- **Fingerprint after:** the same value, so no content changed.
- **Command:** `npm run check`, run once.

## Result
Exit status 1.

| tests | suites | pass | fail | cancelled | skipped | todo | duration |
|---|---|---|---|---|---|---|---|
| 1984 | 8 | 1934 | 1 | 0 | 49 | 0 | 2,114,059 ms (about 35 min) |

## The failing test
`AC-09 (decision 004): a leftover .kordrun-install-<uuid> staging folder is reported as leftover-staging by status, doctor and recover and is never deleted` (kordrun CLI lifecycle suite, `tests/kordrun-fixtures.mjs:941`).

Assertion output, as printed:
- The `doctor` result had `"exit": 4` and the assertion was `4 !== 0` (actual 4, expected 0).
- The `leftover-staging` warning was present as expected. The collector was `"state": "stopped"`, `"port": 59559`, `"healthy": false`.
- The collector details gave `"port_conflict": true`, with the note `"Port 59559 is held by another process; reinstall with install --port <free port>."`
- `pending` was null and the history had only the `init` entry.

This is the same signature as the earlier failure: exit 4, `port_conflict: true`, and a note that a dynamic local port is held by another process.

## AC-13 test
`AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind` passed in this run (30.8 s). It is the test that failed in the first run, so the port collision appears to hit a different test each run.

## Skipped tests
49 skips, the same kinds as the first run:
- 17 opt-in Dayflow checkout tests, which need `KORDRUN_DAYFLOW_CHECKOUT` set.
- 7 `AT-08 [pwsh]` tests, because PowerShell 7 is not installed.
- Symlink tests, because this Windows account lacks the privilege (EPERM).
- Tests that need POSIX file modes or POSIX rename semantics (for example `criterion 4`, `m6`, `R1-a` to `R1-g`, and an `[efficiency]` executable-mode test).
- `verify run: without a usable shell ... shell-unavailable (criterion 24)`, because Git Bash sits at its default location on this host.

## Replay table (verbatim)
```
Bookkeeping replay (counts of coordinator tool calls and records; no time or token figures)
| path                   | route       | runtime_calls | other_shell_calls | gh_calls | file_writes | agent_calls | coordinator_tool_calls | worker_dispatches | records | record_calls | records_per_event | verification_invocations | command_executions | polls | internal_gh_calls |
| ---------------------- | ----------- | ------------- | ----------------- | -------- | ----------- | ----------- | ---------------------- | ----------------- | ------- | ------------ | ----------------- | ------------------------ | ------------------ | ----- | ----------------- |
| old                    | none        | 47            | 2                 | 17       | 45          | 7           | 118                    | 7                 | 28      | 28           | 1                 | 3                        | 2                  | 3     | 0                 |
| new                    | lightweight | 16            | 0                 | 1        | 16          | 2           | 35                     | 2                 | 15      | 6            | 1                 | 2                        | 2                  | 3     | 18                |
| control                | full        | 30            | 0                 | 1        | 30          | 7           | 68                     | 7                 | 29      | 15           | 1                 | 2                        | 2                  | 3     | 18                |
| new (already verified) | lightweight | 1             | -                 | -        | -           | -           | -                      | -                 | -       | -            | -                 | 1                        | 0                  | -     | -                 |
```
The replay test passed. All tests of this task's new suites passed, including the repair-round tests (live-orphan retry, `gh-parameter-invalid`, `--once` observation failure).

The full log is at `/tmp/check2.log` (the shell's temp directory).
