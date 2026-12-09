# F002 plan: evidence publication race

**Defect (user reproduction).** After the final command, `verifyRunMain` calls `writeState(null)` before writing
`NNN-verification.json`. A second process admitted in that gap finds no live owner, resumes the run (all results
complete, nothing executes), publishes the evidence and returns `resumed`; the first then fails with `EEXIST` on its
exclusive evidence write. The command ran once, but the owner reports an error.

A second window exists even with the active state kept: a retry that reads "no completed evidence" under the lock,
then sees the verification file appear before its active-run check, skips that run and would allocate a new run.

**Fix (F2-1).** Keep the owner's claim (`active.runner_pid`, phase `publishing`) in `state.json` through publication.
Publish under the admission lock: acquire it (waiting while another admission holds it), write the verification file,
then clear the active state, then release. Under the lock a retry therefore sees either a live owner (`run-in-progress`)
or committed evidence (`already-verified`). Commands and the after-run manifest stay outside the lock. If the owner
dies before publishing, the existing resume path recovers (completed prefix covers every command, nothing executes).

**Regression (F2-2).** Two real processes, test-only publication hold (same pattern and gating as
`KORDRUN_TEST_VERIFY_ADMISSION_HOLD`) between the last command and publication. While A is paused, B returns
`run-in-progress`; A then publishes and returns `recorded`; C returns `already-verified`. Assert one command execution
and one `*-verification.json`. Written first and observed failing on the current code.

**Owner:** W-impl-b (resume): `tools/workflow/verify-run.mjs`, `tools/workflow/plugin-runtime.mjs` (hold wiring),
`tests/verify-run-race.test.mjs`, `tests/verify-run.test.mjs`, and the audit/workflow docs if the described behavior
changes (`plugin/docs/WORKFLOW.md`, `docs/USER_WORKFLOWS.md`).
**Review:** W-reviewer (resume), read-only, on the stable snapshot.
**Checks:** focused `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` (includes interrupted-run
recovery) on the final snapshot; hosted Linux and Windows required checks on the final head (`ci wait --timeout-minutes 45`).
