Pass 2 of your F001 assignment: the admission lock (plan F1 acceptance). W-tests' regression
`tests/verify-run-race.test.mjs` (read it, do not edit it) failed on your pass 1 code exactly as expected: B passed the
hold while A was inside admission; in one run A died with EEXIST on 001-run/01-unit.json because both used one run
directory (follow-ups/F001/agents/038-tests-race-result.md).

1. Lock: one exclusive file inside the task's evidence directory (for example `evidence/verify-run.lock`, created with
   exclusive creation through the task-file deps, never through a link), holding the holder's PID and acquisition time.
   It covers: the completed-evidence recheck (already-verified / failed-evidence-exists), the active-run and
   run-status-unknown checks, scanRuns, and the claim (allocate + the content manifest + the first state.json write with
   runner_pid, or the resume state write). Release it (remove the file) before the first command starts, and on every
   return or throw inside admission (try/finally). Commands never run under the lock.
2. Contention: when the lock exists and its holder PID is alive, wait (poll about every 100 ms) up to 60 s, then refuse
   with exit 3 `run-in-progress` (details: admission: true, holder pid) and write nothing. When the holder is dead (or
   the file is unreadable/empty and older than a few seconds), remove it and retry acquisition; two recoverers must not
   both win (re-acquire by exclusive creation after removal). Keep the admission hold inside the locked region (where it
   is now), so the race test's B blocks on the lock and never reaches the hold until A has claimed.
3. Keep interrupted-run recovery (resume, abandoned listing, R1) and already-verified reuse unchanged; the existing
   verify run tests must still pass.
4. Add a focused unit test in tests/verify-run.test.mjs for stale-lock recovery (a lock file with a dead PID is removed
   and the run proceeds) and for refusal on a live holder (short wait via an injectable wait bound in deps, so the test
   does not wait 60 s). Add a `run-status-unknown` line next to `run-in-progress` in plugin/skills/test/SKILL.md (now in
   your ownership) and describe the lock briefly where verify run's run-in-progress is documented.
Run `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` and report the output summary. Do not commit.
