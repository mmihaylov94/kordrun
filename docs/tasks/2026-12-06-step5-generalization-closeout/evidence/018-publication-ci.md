# Publication and hosted CI on the first published heads

Observed by the coordinator at 2026-12-06T21:22:55Z with `gh pr view`, `gh pr checks` and `gh run list --commit`. Required checks
come from each repository's `main` ruleset (`gh api repos/<owner>/<repo>/rules/branches/main`); neither has legacy branch
protection.

## Kordrun PR [#10](https://github.com/mmihaylov94/kordrun/pull/10)

- Head `97b03a3f421adda33ddcf58af341c59dedf8c118` (equals the local delivery commit), base `main`, draft.
- Required by the ruleset: "Workflow tooling checks (Linux)", "Workflow tooling checks (Windows)".
- Workflow file: `.github/workflows/workflow-tools.yml` ("Kordrun tooling CI"), event `pull_request`.
- Run [47702415996](https://github.com/mmihaylov94/kordrun/actions/runs/47702415996): completed, success.
  - Linux: SUCCESS ([job](https://github.com/mmihaylov94/kordrun/actions/runs/47702415996/job/146249228387)).
  - Windows: SUCCESS ([job](https://github.com/mmihaylov94/kordrun/actions/runs/47702415996/job/146249228546)).
- The status rollup holds these two checks only; no other run exists for the commit.

## Dayflow PR [#21](https://github.com/mmihaylov94/dayflow/pull/21)

- Head `5d4c7a2d19c76b68ddfad341024f989d3f160500` (the Dayflow PR commit), base `main`, draft.
- Required by the ruleset: "Android checks", "Workflow tooling checks (Linux)", "Workflow tooling checks (Windows)".
- Workflow files: `android-ci.yml` ("Dayflow CI") and `workflow-tools.yml` ("Workflow tooling CI"), event `pull_request`.
- Run [47702453019](https://github.com/mmihaylov94/dayflow/actions/runs/47702453019) "Dayflow CI": success; "Android checks"
  SUCCESS ([job](https://github.com/mmihaylov94/dayflow/actions/runs/47702453019/job/146249347892)).
- Run [47702453030](https://github.com/mmihaylov94/dayflow/actions/runs/47702453030) "Workflow tooling CI": success; Linux SUCCESS
  ([job](https://github.com/mmihaylov94/dayflow/actions/runs/47702453030/job/146249348259)), Windows SUCCESS
  ([job](https://github.com/mmihaylov94/dayflow/actions/runs/47702453030/job/146249347907)).
- The status rollup holds these three checks only.
- Manual acceptance: Dayflow's UI review gate does not apply; the PR changes no app or UI code (workflow configuration,
  validator, tests and docs only).

## Not covered here

The Kordrun audit closure commit that adds this file is a new head. Its checks and the final readiness of both PRs are
reported in the PR bodies and the final reply, not in this file.
