# D016 test writer (repair round 2) result (verbatim report)

---

D016 report: N-1 and N-2 are done, and `node --test tests/config-loader.test.mjs` passes. That run had 359 tests, 357 pass, 0 fail, 2 skipped. I did not run the other test files, `npm test` or `npm run check`.

Changes, all in `C:/Users/mmiha/Programming/kordrun/tests/config-loader.test.mjs`:

- **N-1, F-1 `tasks.root` test:**
  - The launch-argument entry is now `launch(task, '/task/branch', task.record.branch)`, a value that matches the task record.
  - It asserts `withLaunch.ok === true`, with the diagnostics in the failure message.
  - It also asserts `applied_overrides` is non-empty, so the leak check that follows is not vacuous.
- **N-1, F-2 remote part:**
  - It now asserts that a `git.remote-head-unknown` warning is present before the leak check.
- **N-2, new test `F-9 / N-2 on Windows a git.exe or git.com in the repository root is never run, even with a relative PATH`:**
  - Setup:
    - The temp root holds a real executable copy of node named `git.exe`, and a junk text file named `git.com`.
    - `NODE_OPTIONS=--require <hook>` is set in the adapter env. If the copied `git.exe` ever ran, the hook would write a marker file outside the repository.
    - The adapter is `createGitAdapter({ env: { PATH: '.;relative', SystemRoot, NODE_OPTIONS } })`.
  - Assertions:
    - `loadConfig` throws `ERR_KORDRUN_GIT_UNAVAILABLE`.
    - Neither the marker nor a file in the root was created.
  - Platform:
    - It runs on Windows and skips elsewhere with the reason "Windows host only".
    - It ran and passed here.

The two skips are both Windows privilege or platform cases:
- F-4 (symlink loop), which needs symlink privileges (EPERM on this host).
- The earlier file-symlink case, for the same reason.

I did not run this test against the unfixed adapter, so I have not seen it fail. It should fail if the root's `git.exe` is run: the loader would then get the copied node's exit code instead of `ENOENT`, and the marker would exist.
