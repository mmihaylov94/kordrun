# The new F001 tests against the pre-fix tools

- Method:
  - `git archive 42caa70` (the PR head before F001) was exported to a scratch directory outside the
    checkout. The four changed test files were copied over it: `tests/ci-readiness.test.mjs`,
    `tests/ci-fixtures.mjs`, `tests/command-render.test.mjs` and `tests/shell-probe.test.mjs`.
  - The tests were run there with `node --test --test-reporter=tap` (Windows 11, Node v26.13.1,
    Git Bash and Windows PowerShell 5.1 present; pwsh and Linux bash absent).
  - The TAP logs stayed in the scratch directory because they contain absolute paths. The results
    below are transcribed from them.
- `ci-readiness.test.mjs` filtered to "F001": tests 24, pass 0, fail 24.
  - All 13 R-1 subtests and all 9 R-2 subtests fail, as do their two parents.
  - **Caveat:** the failures inspected (R-1 "same-name StatusContext", R-1 "unrestricted",
    R-2 "empty expected_checks") show `decision: undefined`. The old evaluator rejects the bundle
    with exit 2, because `check_runs` and `{workflow, reason}` were unknown inputs. These pre-fix
    failures are therefore interface failures, not proof of the defects. The defects themselves were
    shown on the same pre-fix code by [001-reproductions.md](001-reproductions.md): F1a, F1b and F2
    all `ready`.
- `command-render.test.mjs`: tests 20, pass 14, fail 6.
  - The golden strings fail: C-06, C-07, C-07b and C-13 under Git Bash, plus the two new R-3 prefix
    tests. The old renderer has no `MSYS_NO_PATHCONV` prefix.
- `shell-probe.test.mjs` filtered to "F001": tests 9, pass 3, fail 3, skipped 3 (pwsh and bash not
  run).
  - The failures are all `[git-bash]`, and they are substantive. The leading-slash probe received
    `'C:/Program Files/Git/probe-leading-slash'` instead of `'/probe-leading-slash'`. The other
    path-like values and the exit-status/missing-program probe failed the same way.
  - The passing three are the `[powershell.exe]` variants, where no conversion happens.
- After the fix, all of these pass in the checkout
  ([../agents/030-test-writer-run-result.md](../agents/030-test-writer-run-result.md)).
