Phase 2 is finished except for one failing test. I think that failure is a real defect in `verify run`, and I left the assertion as written.

## Results

All five new suites run, and so do the edited suites (`tests/verification.test.mjs`, `tests/plugin.test.mjs`, `tests/plugin-install.test.mjs`). I ran them with `node --test` per file. I did not run `npm run check`.

| Suite | Result |
|---|---|
| `tests/route-record.test.mjs` | 12/12 pass |
| `tests/batch-record.test.mjs` | 8/8 pass |
| `tests/verify-run.test.mjs` | 21 pass, 1 fail, 1 skip (22 tests in this file) |
| `tests/ci-wait.test.mjs` | 20/20 pass |
| `tests/bookkeeping-replay.test.mjs` | 2/2 pass |
| `tests/verification.test.mjs` | 43/43 pass |
| `tests/plugin.test.mjs` + `tests/plugin-install.test.mjs` | 83 pass, 0 fail, 7 skipped (90 tests) |

The `verify-run` and `ci-wait` counts come from the final combined run (42 tests: 40 pass, 1 fail, 1 skip). The skip is the `shell-unavailable` test on this Windows machine, because Git Bash is installed at its default location (details under "Test adjustments").

## Defects in the implementation

1. **PowerShell progress XML lands in captured output (`verify run`, Windows PowerShell 5.1 via `-EncodedCommand`).**
   - Evidence: the stderr file of a passing command begins `#< CLIXML\r\n<Objs Version="1.1.0.1" ...><Obj S="progress" ...>Preparing modules for first use`. For a failing command it is `#< CLIXML` followed by the real error text.
   - The test `a stream that still leaks after scrubbing is withheld` (criterion 23) fails: with stdout withheld, `results[].summary` is that XML instead of `null`.
   - The cause is in the shell wrapper in `process-runner.mjs`. It does not suppress progress output or request text output (for example `-OutputFormat Text`, or setting `$ProgressPreference`).
   - This is the one failing test, `tests/verify-run.test.mjs:547`. I did not weaken it.
2. **`ci wait` does not name the precondition code on a `head-unavailable` stop.**
   - With an unavailable `--head` it exits 3 and prints a `kordrun-ci-wait` object with `outcome: "precondition"`, empty `reasons`, and no code.
   - The code `head-unavailable` appears only in the saved `readiness.json`.
   - The plan lists `head-unavailable` as an exit-3 precondition. I assert on the saved file and note the gap.
3. **Misleading `decision` at a `timeout` stop.**
   - Intermediate polls skip the verification check, which adds a `verification-invalid` reason.
   - At a timeout the output therefore says `decision: "unverified"` while `ci_state` is correctly `pending`.
   - My test asserts `ci_state` only. This is a low-severity wording issue, not a plan violation.

## Test adjustments

I changed my tests where the plan did not settle the behaviour.

- **Evidence hashes.** They are the portable hash (CRLF read as LF), as for other evidence files.
- **Report exports.** `tests/batch-record.test.mjs` replaces random report and event UUIDs before comparing exports.
- **Lightweight route with a reason.** The recorder accepts it, so I dropped that refusal case.
- **Follow-up route message.** I match it case-insensitively.
- **Legacy task via the CLI.** A `task.json` without a workflow field is refused with "Task workflow does not match this entrypoint". That is unchanged behaviour, so the test asserts the refusal.
- **`ci-wait.mjs` static guard.** The "never runs gh pr ready" regex matched a help string, so I removed it. The no-process-call check remains.
- **`delivery-context` in the replay.** It reports `ok: false` for the fixture's local bare remote, so the replay asserts the configured slug instead of exit 0.
- **Replay `verify run` calls.** The same `--context` file goes to both device-step calls (J2). Delivery events carry `open_items: []`.
- **Interrupted replay row.** A passing-verdict run with only planned device cases gives exit 3 `failed-evidence-exists`, which seems correct. The row therefore completes the device step first and then checks `already-verified`.
- **`shell-unavailable` test on Windows.** It skips where Git Bash exists at its default location. A child process cannot hide `ProgramFiles` on Windows, and the runtime always finds Git Bash there.

## Criteria covered

- **1–8:** `tests/route-record.test.mjs`
- **9–14:** `tests/batch-record.test.mjs`
- **15–25:** `tests/verify-run.test.mjs` (one failing assertion, defect 1; the 24 `shell-unavailable` case skips on this machine)
- **26–29:** `tests/ci-wait.test.mjs`
- **30:** the widened process-call pattern (`tests/verification.test.mjs`), allowed imports for the two new modules, and the hook path and `verify context` loading none of the new modules. The artifact lists and the 48-file count are updated in `tests/plugin.test.mjs` and `tests/plugin-install.test.mjs`. `package.json` lists all five new suites.
- **31:** `tests/bookkeeping-replay.test.mjs`

## Replay counts table (verbatim)

```
Bookkeeping replay (counts of coordinator tool calls and records; no time or token figures)
| path                   | route       | runtime_calls | other_shell_calls | gh_calls | file_writes | agent_calls | coordinator_tool_calls | worker_dispatches | records | record_calls | records_per_event | verification_invocations | command_executions | polls | internal_gh_calls |
| ---------------------- | ----------- | ------------- | ----------------- | -------- | ----------- | ----------- | ---------------------- | ----------------- | ------- | ------------ | ----------------- | ------------------------ | ------------------ | ----- | ----------------- |
| old                    | none        | 47            | 2                 | 17       | 45          | 7           | 118                    | 7                 | 28      | 28           | 1                 | 3                        | 2                  | 3     | 0                 |
| new                    | lightweight | 16            | 0                 | 1        | 16          | 2           | 35                     | 2                 | 15      | 6            | 1                 | 2                        | 2                  | 3     | 18                |
| control                | full        | 30            | 0                 | 1        | 30          | 7           | 68                     | 7                 | 29      | 15           | 1                 | 2                        | 2                  | 3     | 18                |
| new (already verified) | lightweight | 1             | -                 | -        | -           | -           | -                      | -                 | -       | -            | -                 | 1                        | 0                  | -     | -                 |

Interrupted row: n=2, finished before the cut=1, retry executed 1, device step executed 0, rerun executed 0 (verify run calls: 5)
```

- **Control row and the criterion 31 wording.** The control row has 29 records against the old path's 28, because it adds the route record. It records the same event types otherwise, in 15 record calls instead of 28. The criterion says "same records", so please confirm the extra route record is acceptable.
- **Fixture size.** The Dayflow-shaped fixture runs only 2 commands (`android-build` and `android-assemble-debug`), so n is 2 in the interrupted row.

## Files

- `c:\Users\mmiha\Programming\kordrun\tests\route-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\batch-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-wait.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\bookkeeping-replay.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\bookkeeping-replay-fixtures.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verification.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\package.json`

I touched no implementation files or docs, and did not commit or push.
