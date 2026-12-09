The check run on the frozen snapshot exited 1: 1982 tests, 1932 passed, 1 failed, 49 skipped. The one failure is a collector-recovery test that hit a busy local port, which I think is environmental. I edited nothing.

## Commands and environment
- **Directory and host:** repository root `C:\Users\mmiha\Programming\kordrun`, Windows 11 (MINGW64 shell), Node v26.13.1.
- **Before, step 1:** `node C:/Users/mmiha/.claude/skills/kordrun/tools/workflow/plugin-runtime.mjs fingerprint` printed `68dff76270da866aa473009c7519a9aa3c24dc5d1d12aba51d3bd36e6d5d35d5`, exit 0. This matches the snapshot.
- **Step 2:** `npm run check`, run once in the foreground.
- **Step 3:** skipped, because the replay table appeared in the step 2 output.
- **After, step 4:** the same fingerprint command printed `68dff76270da866aa473009c7519a9aa3c24dc5d1d12aba51d3bd36e6d5d35d5` again. No content changed.

## `npm run check` result
Exit status 1.

| tests | suites | pass | fail | cancelled | skipped | todo | duration |
|---|---|---|---|---|---|---|---|
| 1982 | 8 | 1932 | 1 | 0 | 49 | 0 | 1,785,906 ms (about 29.8 min) |

**Failing test, 1:** `AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind`
- It is in the "kordrun crash recovery" suite (`tests/kordrun-fixtures.mjs:941`), which this task did not touch.
- The `kordrun status` call returned exit 4 where the test expects 0.
- The output shows the collector not healthy, with `port_conflict: true` and the note "Port 54670 is held by another process; reinstall with install --port <free port>."
- The fixture had been restored: history ends in `recovered-restored`, and `pending` is null.
- My reading is a busy local port. I did not re-run it, because the prompt allowed only one run.

**Skipped tests, 49** (each marked as skipped in the output):
- 17 are the opt-in Dayflow checkout tests (DE-L1 to DE-L4, E-00 to E-11, LCAP-11 to LCAP-13). They need `KORDRUN_DAYFLOW_CHECKOUT` set.
- 7 are `AT-08 [pwsh]` tests, because PowerShell 7 (`pwsh`) is not installed.
- 2 are symlink tests (P-10 and F-4), for lack of privilege (EPERM). `criterion 6` (settings symlink) is a third skip with the same cause.
- 1 is `verify run: without a usable shell nothing runs and the exit is 3 shell-unavailable`. Git Bash sits at its default location on this host and cannot be hidden from the runtime.
- The rest are Windows-versus-POSIX skips:
  - `B1`
  - `criterion 4` (POSIX mode bits)
  - `m6`
  - `R1-a` to `R1-g`
  - the other symlink and permission cases
- I counted 49 skip lines, but only listed the first 40 above; the remainder are of the same kinds.

All the new tests passed in this run: route-record, batch-record, ci-wait, verify-run and the replay. The PowerShell progress-output test (`still leaks after scrubbing is withheld`, criterion 23), which failed in my earlier run, passed here (line 1824 of the log). The implementation in this snapshot appears to have been fixed since then.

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
Both replay tests passed.

The full log is at `/tmp/check.log` (the shell's temp directory).
