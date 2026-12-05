# D016 — test writer (resume of W-test-writer) — repair round 2

Findings N-1 and N-2 in agents/014-reviewer-rereview-result.md (dispositions reviews/003-rereview-dispositions.md).
- N-1: in the F-1 `tasks.root` test use `launch(task, '/task/branch', task.record.branch)`, assert
  `withLaunch.ok === true` before the leak check; in the F-2 remote part assert the `git.remote-head-unknown`
  warning is present before its leak check.
- N-2: add a Windows-only test (skip elsewhere with a reason): junk `git.exe` and `git.com` files in the temp
  root and a real adapter `createGitAdapter({ env: { PATH: '.;relative', SystemRoot: <from process.env> } })`
  → `ERR_KORDRUN_GIT_UNAVAILABLE`, and the junk files were not executed (e.g. they would create a marker).
Owned: tests/config-loader.test.mjs. Implementer (D015) edits config-loader.mjs in parallel (N-3 PATH key
choice; behaviour for your N-2 case unchanged). Run `node --test tests/config-loader.test.mjs` once at the end
and report counts. Budget turns.
