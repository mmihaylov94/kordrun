# D036 result: check runner, package test through npm on snapshot 5

Status: completed. Verbatim final report returned by runtime a39ceb39605385e8d. Telemetry from the task notification:
53900 subagent tokens, 2 tool uses, 27238 ms.

---

`npm run test:package` passed on snapshot 5. It exited 0 with 2 tests, 2 pass, 0 fail, 0 cancelled, 0 skipped and 0 todo, in about 17.5 s. There were no failures or skips.

- **Fingerprint:** `20e82f5358290460d599dcff55f497db4e0da73675b8f0ad96bac2e2c94b323d` before and after, matching the expected value, so no content changed.
- **Package test:** the test that failed in the bare `node --test` run in D033 is now covered, since npm supplies the `npm_execpath` it checks for. I did not inspect the second test.
- **Run:** I ran it once and did not rerun it, as instructed. I edited nothing.
- **Environment:** Windows 11, Node v26.13.1, Git Bash, repository root `c:\Users\mmiha\Programming\kordrun`.
- **Log:** `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\s5-package.log`.

Together with the D033 results, snapshot 5 has no failures in the scoped files. Those results are `npm run validate` passing, 107 of the other 114 tests in the four-file run passing, and the 7 skips being environmental POSIX or Windows skips.
