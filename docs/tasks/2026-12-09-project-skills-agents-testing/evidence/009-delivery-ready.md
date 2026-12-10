# Delivery: PR #17 ready for review on head c437e9e

- PR: https://github.com/mmihaylov94/kordrun/pull/17. It is open and was marked ready for review after the
  readiness decision. It has not been merged, and auto-merge is not enabled.
- Head: `c437e9e7b14fcc9a9103c911215351e9bc9fb9ea` (the audit closure commit, on top of the delivery commit ad1e32d).
- Run 48423956991 (https://github.com/mmihaylov94/kordrun/actions/runs/48423956991):
  - Workflow tooling checks (Linux): success (4 min 37 s).
  - Windows tests (shards 1 to 4 of 4): success.
  - Workflow tooling checks (Windows), the required aggregate: success.
- Readiness:
  - [evidence/ci/003](ci/003/wait.json): `ci-terminal`, decision ready.
  - [evidence/ci/004](ci/004/wait.json): `--once` immediately before `gh pr ready`, decision **ready**,
    `ci_state` success, no reasons. The head recheck equals the intended head.
- Manual acceptance: none applies, because the task is unconfigured. There are no earlier tasks to carry.
- This file and its delivery record were written after the head commit. They are not part of that
  commit's content; a later task preserves them, as this task did for PR #16's evidence/ci/005.
