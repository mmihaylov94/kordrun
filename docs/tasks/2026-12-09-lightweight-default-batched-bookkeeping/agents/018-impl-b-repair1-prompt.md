# Implementer B resume (D018, W-impl-b, resume): repair round 1

Read decisions/003-review-dispositions.md and agents/017-reviewer-result.md. Fix in your files only: M1 (signal
handlers killing the child tree; active child PID in state.json; retry with a live PID exits 3 `run-in-progress`,
nothing run), M2 (`gh-parameter-invalid` exit 3, validated before the loop and caught in the loop, wait.json written
when a directory exists), m2 (reject `.`/`..` segments in slug and branch), m3 (--once failed observation →
`observation-failed`), m4 (run list in route order), m5 (abandoned_runs lists only runs abandoned by this call).
Update plugin/skills/test and ci SKILL.md where behavior changed. Run node --test tests/verify-run.test.mjs
tests/ci-wait.test.mjs tests/verification.test.mjs (the test writer adds repair tests in parallel; do not edit
tests). Report changes, exact new codes/fields, and results. Do not commit.
