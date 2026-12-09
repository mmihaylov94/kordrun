# D028: implementer B, focused CI fix (resume)

Hosted Linux CI failed on PR #16, head `9ef0a17`. Read evidence/005-ci-linux-failure.md in this task directory.
22 tests failed with `shell-unavailable: /bin/sh was not found`. Windows passed.

Root cause, confirmed by the coordinator:
- `tools/workflow/process-runner.mjs` line 20 defines `isFile` with `lstatSync(path).isFile()`. That call does not follow
  symlinks.
- On Ubuntu, `/bin/sh` is a symlink to dash, and `pwsh` is usually `/usr/bin/pwsh`, a symlink. `resolveShell` rejects
  both. `findOnPath` has the same flaw.

## Fix

**Owned files:**
- `tools/workflow/process-runner.mjs`
- `tests/verify-run.test.mjs` (regression test only)

**Code change:**
- Resolve executables by following links: use `statSync(path).isFile()` for the shell and PATH lookups.
- Check whether any other `lstat`-based executable check in `process-runner.mjs` or `verify-run.mjs` has the same flaw.
  Fix only what blocks executable resolution, and report anything else you find.
- Do not weaken a security property. If you think `lstat` was deliberate, say why. Note that the Windows WSL-launcher
  skip works on directories, not on link status.

**Regression test:** add a focused test that fails on the old code and passes on the fix.
- Create a temporary directory holding an executable file and a symlink to it, named `pwsh`. Then:
  - Check that `resolveShell('powershell', { platform: 'linux', env: { PATH: dir } })` resolves through the symlink.
  - If you can inject the path, also check the posix case. Otherwise the PATH case is enough.
- Skip the test only when creating the symlink fails. That can happen on Windows with EPERM. Do not skip for any other
  reason.

## Checks
- Run the new test and `node --test tests/verify-run.test.mjs` on this Windows machine.
- Report the exact commands and results.
- Do not run the full suite; the coordinator runs the scoped final check.
- Do not commit or push.

## Return
- The diff summary.
- The test name.
- Whether the new test fails on the old code. Show it by temporarily reverting, or explain why that is not possible on
  Windows.
- The check results.
- Anything else you found.
