# F001 publication and hosted CI on the fix head (observed)

- Fix commit `0d23906a973f52ceace09d036e2c4b47b38bb736` on `feat/2026-12-07-step6-claude-plugin-packaging`, on top of
  the earlier head 85bea28. It is based on `origin/main` d7cb89e, fetched after the push; still the latest main.
  Pushed with `git push -u origin HEAD:refs/heads/feat/2026-12-07-step6-claude-plugin-packaging`.
- Pull request https://github.com/mmihaylov94/kordrun/pull/11 was converted to draft before the push.
- Hosted run "Kordrun tooling CI" 47828348820 (event `pull_request`) on head 0d23906: `success`.
  - Workflow tooling checks (Linux): success, 13:14:17Z to 13:16:28Z (2 min 11 s).
  - Workflow tooling checks (Windows): success, 13:14:17Z to 13:24:45Z (10 min 28 s; the job timeout is 15 min).
  - Both job logs print `Kordrun plugin artifact: version=0.2.0-dev.0.d2f83c14b7b2
    source_hash=d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86`. This equals the live-accepted
    candidate, so the F001 fix left the tested artifact identity unchanged.
  - These jobs run the full validate and test suite, the local packaging test and the artifact build and verify, on
    Ubuntu 24.04 and Windows.
- Readiness evaluation [ci/002](ci/002/readiness.json) over the saved observations: decision `pending`, the only
  reason `head-recheck-missing`. The required set comes from the repository ruleset (Workflow tooling checks Linux
  and Windows, app 15368), and both succeeded. Redaction: [ci/002/redaction.md](ci/002/redaction.md).

The audit closure commit that adds this file changes the head. Its own required checks, the head recheck and the
ready transition are observed afterwards and reported in the pull request and the final reply, not in a further
commit.
