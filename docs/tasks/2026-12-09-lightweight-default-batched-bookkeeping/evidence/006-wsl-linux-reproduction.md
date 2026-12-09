# Linux reproduction and checks in WSL Ubuntu (coordinator-run)

Machine: this developer machine's WSL 2 Ubuntu. `/bin/sh -> dash` is a symbolic link, the same as on the hosted Ubuntu
runner. Node v22.23.5 comes from mise (`mise exec node@22.23.5 --`). Each run copied the working tree to a Linux
directory under the WSL home (tar, without `node_modules` and `.kordrun`) and ran there. This is local evidence; it does
not replace the hosted Linux check on the PR head.

## 1. Reproduction of the hosted failure and the D028 fix

Command: `node --test tests/verify-run.test.mjs tests/bookkeeping-replay.test.mjs`

| content | tests | pass | fail | D028 regression | R3 SIGTERM |
| --- | --- | --- | --- | --- | --- |
| HEAD `9ef0a17`'s `process-runner.mjs` with the D028 regression test | 26 | 4 | 22 | not ok (`shell-unavailable`, "/bin/sh was not found") | not ok |
| D028 fix | 26 | 23 | 3 | ok | ok |

- With HEAD's `process-runner.mjs`, the same 22 failures appear as on the hosted Linux job, with the same
  precondition. So the regression test fails on the old code.
- With the D028 fix, three failures remain: criterion 16 (`tests/verify-run.test.mjs:136`), the criterion 22 posix
  corpus (`:573`) and its parent. All three assert that `execution.shell_executable` is a name, never a path, and
  they got `'/bin/sh'`. They had never run before because shell resolution failed first. D029 fixes the label.

## 2. Snapshot 4 (after D029 and the two doc lines)

- Command: `node --test tests/verify-run.test.mjs tests/bookkeeping-replay.test.mjs`. Exit 0: tests 26, pass 26,
  fail 0, skipped 0.
- Command: `npm run check`. Exit 0: tests 1967, pass 1926, fail 0, skipped 41.

The copied tree's content matches snapshot 4 exactly. It has the same 179 paths and the same SHA-256 of every file as
`evidence/007-content-manifest.json`, fingerprint `016f597f…`. The Linux fingerprint (`4c35799a…`) differs only
because the file modes are recorded differently (Windows 0, the WSL copy 73).
