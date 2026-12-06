# Publication (observed)

- **PR:** https://github.com/mmihaylov94/kordrun/pull/9. Draft, base `main`, head branch
  `feat/2026-12-06-configuration-aware-agent-profiles`.
- **Feature commit:** `5eb26624440d8dcc6a08501acb1de7b7efa93e3f`. It contains the feature, this task's audit and
  outcome 001. Its content matches the round-2 snapshot 29087709 (evidence/011).
- **Required checks:** the "Protect main" ruleset requires both of these checks and runs them in strict mode.
- **Hosted CI on `5eb2662`:** "Kordrun tooling CI", run https://github.com/mmihaylov94/kordrun/actions/runs/47623102016,
  triggered by the pull request.
  - Workflow tooling checks (Linux): success, 07:29:26Z to 07:30:56Z.
  - Workflow tooling checks (Windows): success, 07:29:27Z to 07:36:09Z.
  - No other workflow runs or external statuses appear for this commit. The PR rollup has two entries.
- **Readiness cross-check:** `ci-readiness` was not run. This repository has no `kordrun.config.json`, so
  configured CI readiness does not apply.
- **Still pending:**
  - The PR is still a draft.
  - The audit closure commit that records this evidence becomes the new head, and that head must pass its own
    checks before the PR is marked ready. Those results are kept in the PR, not in this audit.
- **Merge:** none.
