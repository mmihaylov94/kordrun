# F001 publication (observed)

## PR and commit

- **PR:** https://github.com/mmihaylov94/kordrun/pull/9 (base `main`, head branch
  `feat/2026-12-06-configuration-aware-agent-profiles`).
  - Before the push, the PR was converted back to draft with `gh pr ready 9 --undo`. It is still a draft.
  - The PR description was updated to cover the F001 fixes, the actual test results, the remaining limits
    and a link to F001 outcome 001.
- **F001 commit:** `a3498973cfeba643a1119ba7d394cdfad70b0cca`.
  - It was pushed as a fast-forward from `793c6ae` with an explicit refspec and no force.
  - It contains the F1 and F2 fixes, the regressions, the documentation, the F001 audit and F001 outcome 001.
  - Its non-audit content matches the final snapshot 85c12e17 (evidence/011, 013).

## Hosted CI on `a349897`

- **Required checks:** the "Protect main" ruleset requires both checks below and runs them in strict mode.
- **Run:** "Kordrun tooling CI", https://github.com/mmihaylov94/kordrun/actions/runs/47636286975, triggered by
  the pull request.
  - Workflow tooling checks (Linux): success, 10:02:33Z to 10:04:08Z.
  - Workflow tooling checks (Windows): success, 10:02:32Z to 10:08:14Z.
- The PR rollup for this head has exactly these two entries, both SUCCESS.

## Readiness cross-check

`ci-readiness` was not run. This repository has no `kordrun.config.json`, so configured CI readiness does not
apply.

## Still pending

- The audit closure commit that records this evidence becomes the new head. That head must pass its own
  checks before the PR is marked ready. Those results are kept in the PR, not in this audit.

## Merge

None.
