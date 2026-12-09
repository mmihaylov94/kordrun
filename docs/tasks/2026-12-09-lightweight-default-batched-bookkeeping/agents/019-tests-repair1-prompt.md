# Test writer resume (D019, W-tests, resume): repair round 1 tests

Read decisions/003-review-dispositions.md. Implementer B is fixing M1, M2, m2-m5 in parallel with these
interfaces: retry while the recorded child PID is alive exits 3 code `run-in-progress` with nothing run (state.json
holds the active PID); ci wait invalid slug/base exits 3 with code `gh-parameter-invalid`; ghArgs refuses `.`/`..`
segments; `ci wait --once` with a failed pr_view or run_list gives outcome `observation-failed`; abandoned_runs lists
only runs abandoned by the current call. Add tests for each in your files (tests/verify-run.test.mjs,
tests/ci-wait.test.mjs), adjust the existing interrupt test so it covers the live-orphan refusal then the retry after
release, and fix the typo at tests/verify-run.test.mjs:489 ('C:\\Program Files'). Write first; run your two files
only after B reports done (the coordinator will tell you), or now if B's code is already in place — then report
counts. Do not edit implementation files.
