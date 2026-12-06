# Publication (observed)

- PR: https://github.com/mmihaylov94/kordrun/pull/7, draft, base `main`, head branch
  `feat/2026-12-05-config-aware-verification`.
- Commits:
  - `e7826cc2fc26616c9936b145529d29122f3e016e`: the feature with its audit and outcome 001.
  - `f6742536300f797d176deab53172cc6f35226b05`: the hosted-CI fix (K-8) with outcome 002.
- Hosted CI "Kordrun tooling CI":
  - On `e7826cc`, run 47583176423: both jobs failed (evidence/012).
  - On `f674253`, run https://github.com/mmihaylov94/kordrun/actions/runs/47584997126:
    - Workflow tooling checks (Linux): success, 23:55:39Z to 23:56:47Z.
    - Workflow tooling checks (Windows): success, 23:55:38Z to 00:00:45Z, about 5 minutes against the
      15-minute limit.
- AC20 (non-deciding): `ready` on `f674253` (evidence/017).
- The PR is still draft. The audit closure commit that records this evidence is a new head, so its
  own checks must pass before the PR is marked ready. Those results live in the PR, not in this
  audit.
- No merge.
