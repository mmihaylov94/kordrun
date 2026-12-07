# Publication and hosted CI on the delivery head (observed)

- Delivery commit `de17adc64c5839fab3fc28043589c8968c6e6247` on `feat/2026-12-07-step6-claude-plugin-packaging`, based on
  `origin/main` d7cb89e (fetched before the push; still the latest main). Pushed with
  `git push -u origin HEAD:refs/heads/feat/2026-12-07-step6-claude-plugin-packaging`; the freeze commit d623011 went
  out with it.
- Draft pull request: https://github.com/mmihaylov94/kordrun/pull/11 (base `main`).
- Hosted run "Kordrun tooling CI" 47809630082 (event `pull_request`) on head de17adc: `success`.
  - Workflow tooling checks (Linux): success, 11:23:37Z to 11:25:38Z (2 min 1 s).
  - Workflow tooling checks (Windows): success, 11:23:38Z to 11:31:34Z (7 min 56 s; the job timeout is 15 min).
  - Both job logs print `Kordrun plugin artifact: version=0.2.0-dev.0.d2f83c14b7b2
    source_hash=d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86`, equal to the live-accepted candidate
    (AC-13).
- Readiness evaluation [ci/001](ci/001/readiness.json) over the saved observations: decision `pending`, the only
  reason `head-recheck-missing`. The required set comes from the repository ruleset (Workflow tooling checks Linux
  and Windows, app 15368), and both succeeded.

The audit closure commit that adds this file changes the head. Its own required checks, the head recheck and the
ready transition are observed afterwards and reported in the pull request and the final reply, not in a further
commit.
