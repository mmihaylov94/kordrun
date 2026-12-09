# D028 result: implementer B, focused CI fix

Status: completed. Verbatim final report returned by runtime a68c3a960cf1fc832, with telemetry from the task
notification: 115957 subagent tokens, 25 tool uses, 361681 ms.

---

I fixed shell resolution so it follows symbolic links, which should clear the 22 Linux failures. That is unconfirmed: the new regression test skips on this Windows machine, so neither the fix nor the old-code failure has been run against a real symlink here. Nothing was committed or pushed.

**Diff summary** (2 files, 39 lines added, 4 removed)
- `tools/workflow/process-runner.mjs`: `isFile`, used for the PATH lookup and the fixed shell locations (`/bin/sh`, the pwsh/powershell.exe/Git Bash locations, taskkill), now checks with `statSync`, which follows links. If that throws, it falls back to the old `lstatSync` check. So everything accepted before is still accepted, plus link targets that are regular files. A dangling link or a link to a directory is still refused.
- `tests/verify-run.test.mjs`: one new test and its imports, `resolveShell` from `process-runner.mjs` and a few `node:fs`/`node:os` functions.

**Security:** `lstat` was not deliberate. I wrote it in D007 to mean "a regular file", and it has no security role here:
- The candidates are PATH entries or fixed system locations, and `spawn` follows links anyway.
- The WSL-launcher skip works on directories, so it is unchanged.
- The fallback is there because I'm not sure `stat` can open Windows app execution aliases (for example a Store-installed pwsh), and they should not start being refused.

**Test name:** `verify run: shell resolution accepts an executable reached through a symbolic link (D028 regression)`
- It creates a temporary directory with an executable `pwsh-real` and a symlink `pwsh` pointing to it.
- It asserts that `resolveShell('powershell', { platform: 'linux', env: { PATH: dir } })` returns ok, with the link path itself as `executable` and the label `pwsh`.
- It then deletes the target and asserts that the dangling link is refused.
- It skips only when creating the symlink fails with EPERM; any other error makes the test fail.
- The posix case is not covered, because `/bin/sh` is hard-coded and cannot be injected.

**Does it fail on the old code:** I could not show it here.
- This Windows account cannot create file symlinks, so the test skips with EPERM.
- WSL Ubuntu is installed (its `/bin/sh` is a link to dash) but has no Node, and I did not install one.
- Reading a WSL symlink from Windows Node over `\\wsl.localhost` gives EISDIR from `lstat`, so that does not reproduce the bug either. I removed those temporary files.

The expected failure on Linux follows from how `lstat` works: on a symlink it reports a link, not a file, so `isFile()` is false. The old `findOnPath` would then return null, and `resolveShell` would return ok:false. The first assertion would fail. The hosted Linux run is where this gets confirmed.

**Checks**
- `node --test --test-name-pattern="D028 regression" tests/verify-run.test.mjs`: 1 test, skipped (EPERM).
- `node --test tests/verify-run.test.mjs`: 25 tests, 22 pass, 0 fail, 3 skipped. The skips are the new test (EPERM), the R3 SIGTERM test (POSIX only) and criterion 24 (Git Bash is always found on this machine).

**Other findings**
- None of the other `lstat` uses in `verify-run.mjs` or `ci-wait.mjs` resolves an executable; `verify-run.mjs` and `ci-wait.mjs` contain none at all. The `lstat` checks in other modules deliberately refuse links for task, audit and config files, and I left them alone.
- `gh` is started by name through `execFile`, which follows links, so it is not affected.
- The test fixtures detect shells with `existsSync`, which also follows links, so they agree with the fix.

---

Coordinator note: WSL Ubuntu does have Node 22.23.5 through mise (not on the default shim), so the coordinator runs the
Linux reproduction there; see evidence/006-wsl-linux-reproduction.md.
