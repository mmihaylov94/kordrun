/kordrun:follow-up docs/tasks/2026-12-08-verification-reuse-stall-detection

Fix the CI wait reporting blocker on PR #15. Stay on the existing feature branch and append to the existing task audit.

Kordrun saves the outcome report before publication. In `tools/workflow/progress.mjs`, `taskProgressContext` treats that outcome as the end of pending work once all agents have returned. If a later progress event opens a CI wait, `runtime progress` still reports `idle` with `open_wait: null`, even though `wait_ms` increases. I reproduced this on `5fe4fb1` one minute and 33 minutes into a declared CI wait.

Make the progress state honor an open CI wait after the outcome is saved. Report `waiting-ci` within the configured threshold and `long-running` after it, with the wait visible in both cases. Return to `idle` after the wait closes if no other work is pending. Preserve the existing outcome-before-publication sequence.

Add a deterministic CLI regression test covering that exact sequence. Verify that the progress audit records the transitions and that a completed task with no open wait still reports `idle`. Run the focused progress suites.

Append the reproduction, fix, and verification to the existing audit. Refresh the PR description, commit and push to the same branch, and wait for both required Linux and Windows checks to pass on the final head. Report the head SHA and CI links, then leave PR #15 open for review.
