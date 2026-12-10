# CI on the delivery commit ad1e32d (PR #17)

- Head: `ad1e32d4f9c17a13dcfbee2fc5162a7325560597` (the delivery commit; content snapshot S3, fingerprint 901824c6).
- Run 48422312464: https://github.com/mmihaylov94/kordrun/actions/runs/48422312464
  - Workflow tooling checks (Linux): success (4 min 28 s).
  - Windows tests (shards 1 to 4 of 4): success (4 min 37 s, 6 min 20 s, 5 min 33 s, 7 min 20 s).
  - Workflow tooling checks (Windows), the required aggregate: success.
- Readiness:
  - [evidence/ci/001](ci/001/wait.json): `unverified`. The first wait's gates file had no decision for the
    Windows aggregate job, whose job-level condition (`if: always()`) is outside the inventory subset.
    The checks were still running at that point.
  - [evidence/ci/002](ci/002/wait.json): `ci-terminal`, decision **ready**, `ci_state` success, no
    reasons, no warnings (final poll: [poll-006/readiness.json](ci/002/poll-006/readiness.json)). It
    used the same job decision as PR #16 (expected check "Workflow tooling checks (Windows)"; see the job
    comment in .github/workflows/workflow-tools.yml). The required set comes from the readable ruleset:
    both tooling checks, bound to provider 15368 (GitHub Actions). The Actions check runs on the head
    satisfy it.
- Manual acceptance: none applies, because the task is unconfigured. There are no earlier tasks to carry.
- The PR stays a draft until the audit closure commit that carries this file passes its own checks.
  This file does not contain that commit's results; they are reported in the PR.
