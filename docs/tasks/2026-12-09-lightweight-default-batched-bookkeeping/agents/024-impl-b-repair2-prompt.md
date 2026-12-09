# Implementer B resume (D024, W-impl-b, resume): repair round 2 (last)

Read agents/023-reviewer-recheck-result.md and decisions/004-repair2-dispositions.md. Fix in your files only:
R1 (runInProgress must skip run directories that any run's `abandoned` list names, and must not keep re-checking a
run once a later call confirmed it dead and abandoned it; optionally compare Windows process creation time with
active.started_at to ignore reused PIDs), R2 (non-Windows: always signal the process group, ignore ESRCH), R4 (fix
the --once observation-failed next_action text, move the writeTaskFile doc comment back, document signal exit codes
128+N in plugin/skills/test/SKILL.md). Run node --test tests/verify-run.test.mjs tests/ci-wait.test.mjs (the test
writer adds R1/R3 tests in parallel; do not edit tests). Report changes, exact signal exit codes, results.
