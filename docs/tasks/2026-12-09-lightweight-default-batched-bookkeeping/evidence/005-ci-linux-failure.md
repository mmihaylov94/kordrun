# Hosted CI failure on the published head

- PR: https://github.com/mmihaylov94/kordrun/pull/16 (draft)
- Head: `9ef0a17aa99699b4d19f7eac012a686e8ceb4b4c` (audit closure commit on top of delivery commit `059362c`)
- Workflow tooling checks (Windows): success
- Workflow tooling checks (Linux): failure, run 48283272492, job 148231336731,
  https://github.com/mmihaylov94/kordrun/actions/runs/48283272492/job/148231336731
- Linux totals from the job log: tests 1967, pass 1915, fail 22.

## Failing tests (Linux only)

- `tests/bookkeeping-replay.test.mjs`: tests 9 and 10 (replay, criterion 31).
- `tests/verify-run.test.mjs`: tests 1290–1304 and 1307–1311. Inside test 1304, the subtests
  "posix: extra_args are literal arguments" and "powershell: extra_args are literal arguments" fail.

Every failure whose error the log prints has the same precondition:

```json
{
  "kind": "kordrun-precondition",
  "code": "shell-unavailable",
  "message": "/bin/sh was not found",
  "details": { "shell": "posix" }
}
```

## Root cause (confirmed from the code)

- `tools/workflow/process-runner.mjs` defines `isFile` as `lstatSync(path).isFile()`. That check does not follow symbolic
  links.
- On the Ubuntu runner, `/bin/sh` is a symlink to `dash`, so `resolveShell('posix')` reports `shell-unavailable`.
- The same check in `findOnPath` also rejects a `pwsh` reached through a symlink, such as `/usr/bin/pwsh`. That is why the
  PowerShell corpus subtest fails too.
- On Windows the resolved executables are regular files, so the Windows job passed.
- No earlier local run exercised a Linux shell: the outcome report lists "Not checked on Linux yet".
- This is a code defect, not the collector port race, so rerunning the same head is not appropriate.

## Next

A focused fix plus a regression test, then a targeted review and a scoped check. After that, a new commit and push. The
new head then needs passing Linux and Windows checks.
