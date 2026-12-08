# Evidence 016: publication and hosted CI

- PR: https://github.com/mmihaylov94/kordrun/pull/13 (base `main`, head branch
  `feat/2026-12-08-step8-permission-profiles`), opened as a draft 2026-12-08.
- Head 1: c771e4b6500bcbef9ea1d31d70752a065955db11. Run 48129395074: Windows pass (10m21s), Linux fail (3m38s;
  three step 8 test assertions). Evidence: evidence/014-ci-head1-linux-failure.md, evidence/ci/001/ (decision
  `blocked`).
- Head 2: 3e1e384948d5625070d689a907684e1f5358ee50 (test repair D025, review D026, outcome 002). Run 48134585883:
  - Workflow tooling checks (Linux): pass, 3m29s
    (https://github.com/mmihaylov94/kordrun/actions/runs/48134585883/job/147719523199)
  - Workflow tooling checks (Windows): pass, 13m21s
    (https://github.com/mmihaylov94/kordrun/actions/runs/48134585883/job/147719522785)
  - Required set from the `main` ruleset: both checks (provider 15368). Evaluator decision `ready`, ci_state `success`,
    no reasons or warnings, head rechecked immediately before (evidence/ci/002/).
  - The PR was marked ready for review at this head. Not merged; merging is the owner's decision.
- An audit closure commit that records this delivery follows head 2. Its own hosted checks are observed after the push
  and reported in the PR and the final chat report, not in this file.
