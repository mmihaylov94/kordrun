# D014 — resume W-tests as the designated sole check runner (snapshot S1)

Writes are frozen. Snapshot S1 manifest: `evidence/001-content-manifest.json`, fingerprint
`b82452a9659a24b1c33f976c50aad435b90fe1f4a2d54c2724683c807e193d5e` (task audit excluded). You are the only process
running checks now; a reviewer and a docs drafter work read-only in parallel. Do not edit any file except the one
evidence file below.

In the worktree `c:\Users\mmiha\Programming\kordrun-verification`, using the Bash tool:

1. Before: `node C:/Users/mmiha/.claude/skills/kordrun/tools/workflow/plugin-runtime.mjs fingerprint --compare docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/001-content-manifest.json` (expect exit 0).
2. Run `npm run check` once, capturing stdout+stderr to a scratch file under `.kordrun/` and the exit status, and
   measure wall-clock elapsed time (`date +%s` before/after). Use a long timeout (the suite takes several minutes);
   run it in the background if needed and wait for completion without polling in a tight loop.
3. After: repeat the fingerprint compare (expect exit 0; a change means the evidence is invalid — report it).
4. Save `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/002-checks-s1.md` (create once; never
   overwrite) containing: command, cwd (repository-relative: worktree root), platform/Node version (`node --version`),
   start/end UTC times and elapsed seconds, exit status, the summary lines (tests/pass/fail/skipped/duration) for the
   validate step and the test step, the names and first error lines of any failing tests, the before/after compare
   results, and the subtest names and outcomes of `tests/verification-dayflow-shape.test.mjs` and
   `tests/progress-classifier.test.mjs` as they appear in the output. Do not paste the whole log; no absolute paths of
   the user's home or the repository root in that file.

Report the same facts briefly. A failure is reported, never retried silently or "fixed".
