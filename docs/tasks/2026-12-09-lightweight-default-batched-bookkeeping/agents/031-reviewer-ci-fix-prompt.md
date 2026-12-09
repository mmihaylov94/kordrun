# Targeted review (D031, W-reviewer, resume): hosted Linux CI fix, snapshot 4

Your gate verdict on snapshot 3: agents/027-reviewer-gate-result.md (conditional on hosted Linux and Windows checks).
The hosted Linux check then failed on head 9ef0a17: evidence/005-ci-linux-failure.md (22 tests, `shell-unavailable`,
because `isFile` in tools/workflow/process-runner.mjs used lstat and Ubuntu's /bin/sh and /usr/bin/pwsh are symlinks).
Not the port race, so no rerun of the same head.

Fixes (delta from snapshot 3: evidence/007-manifest-delta.json; review the diff with your read tools against the
committed HEAD versions):
- D028 (agents/028-impl-b-ci-fix-result.md): `isFile` follows links with statSync, lstat fallback; regression test
  `verify run: shell resolution accepts an executable reached through a symbolic link (D028 regression)` in
  tests/verify-run.test.mjs.
- D029 (agents/029-impl-b-label-fix-result.md): the Linux posix evidence label is `sh` instead of `/bin/sh` (the tests at
  tests/verify-run.test.mjs:136 and :573 require a name, never a path; they first ran on Linux after D028).
- Coordinator doc lines: plugin/docs/AUDIT.md (~372) and plugin/docs/WORKFLOW.md (~264).

Actual results: evidence/006-wsl-linux-reproduction.md (WSL Ubuntu: old code 22 fail incl. the regression test; snapshot 4
scoped 26/26 and `npm run check` exit 0, 1926/1967 pass, 41 skipped). The Windows `npm run check` on snapshot 4 is running
now (D030); you will receive it before the gate closes.

Check: correctness and safety of following links for executable resolution (any path where a link should still be
refused?), the dangling-link and Windows fallback behavior, the regression test's skip condition, the label change's effect
on resume identity (B notes an interrupted Linux run from the old label is abandoned, not resumed), and whether any other
doc or test still names `/bin/sh` as a label. Return findings and a gate verdict conditional on D030 and the hosted checks.
Read-only.
