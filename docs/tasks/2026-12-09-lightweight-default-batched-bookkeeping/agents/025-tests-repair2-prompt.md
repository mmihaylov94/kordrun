# Test writer resume (D025, W-tests, resume): repair round 2 tests

Read decisions/004-repair2-dispositions.md and agents/023-reviewer-recheck-result.md (R1, R3). In
tests/verify-run.test.mjs add: (R1) an abandoned run directory whose state.json `active.runner_pid` (and child_pid)
point to a live unrelated process (e.g. a spawned sleeper you control) must not block a new verify run with other
inputs, and a later call must not re-check it; (R3) a POSIX-only test (skip on win32 with reason) that sends SIGTERM to
the runtime during a blocked command and asserts exit 143 and that a grandchild marker never appears. B is changing
the implementation in parallel; run your file after B reports (or now if the code is in place) and report counts.
Do not edit implementation files.
