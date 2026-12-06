# F002 publication (observed)

## PR and commit

- **PR:** https://github.com/mmihaylov94/kordrun/pull/9 (base `main`, head branch
  `feat/2026-12-06-configuration-aware-agent-profiles`).
  - Before the push, the PR was converted back to draft with `gh pr ready 9 --undo`. It is still a draft.
  - The PR description was updated to explain the final attribution rule, the report validation and the remaining
    limits, and to link F002 outcome 001.
- **F002 commit:** `e8ef6183957dab9caaed7d06e5841d3c32c85137`.
  - It was pushed as a fast-forward from `54aecc2` with an explicit refspec and no force.
  - It contains the attribution fix, the regressions, the documentation, the F002 audit, the refreshed telemetry
    reports and F002 outcome 001.
  - Its non-audit content matches the final snapshot 8e9cad55 (evidence/007, 009). `fingerprint --compare` reported
    it unchanged just before the commit.

## Hosted CI on `e8ef618`

- **Required checks:** the "Protect main" ruleset requires both checks below and runs them in strict mode.
- **Run:** "Kordrun tooling CI", https://github.com/mmihaylov94/kordrun/actions/runs/47643995543, triggered by
  the pull request.
  - Workflow tooling checks (Linux): success, 11:28:33Z to 11:30:01Z.
  - Workflow tooling checks (Windows): success, 11:28:33Z to 11:35:54Z.
- The PR rollup for this head has exactly these two entries, both SUCCESS.

## Readiness cross-check

`ci-readiness` was not run. This repository has no `kordrun.config.json`, so configured CI readiness does not
apply.

## Still pending

- The audit closure commit that records this evidence becomes the new head. That head must pass its own
  checks before the PR is marked ready. Those results are kept in the PR, not in this audit.

## Merge

None.
