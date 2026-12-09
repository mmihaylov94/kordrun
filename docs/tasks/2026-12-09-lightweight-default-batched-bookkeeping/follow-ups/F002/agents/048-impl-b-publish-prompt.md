# D048, W-impl-b (resume): F002 evidence publication race

Follow-up F002 on PR #16. Request: `follow-ups/F002/prompt.md`. Plan: `follow-ups/F002/plan.md` (read it; it is short).
Changed facts since your last result (D045): F001 is committed and pushed (head `1d326cd`); nothing else touched your files.

**Defect.** In `verifyRunMain` (`tools/workflow/verify-run.mjs`), `writeState(null)` (about line 608) runs before the
exclusive write of `NNN-verification.json` (about line 634). A second process admitted in that gap sees no live owner,
resumes the run (nothing left to execute), publishes and returns `resumed`; the owner then fails with `EEXIST`.

**Do, in this order:**
1. **Regression first.** In `tests/verify-run-race.test.mjs` add a two-process test at the publication boundary, using a
   new test-only hold `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` wired exactly like `KORDRUN_TEST_VERIFY_ADMISSION_HOLD`
   (`plugin-runtime.mjs` `testAdmissionHold`; inert unless the variable is set): A pauses after its last command and
   before publication; B must return `run-in-progress` and execute nothing; release A, which must publish and return
   `recorded` (exit 0); C must return `already-verified`. Assert the command executed exactly once and exactly one
   `*-verification.json` exists. Run it on the current code (hold wired, fix not yet applied) and keep the observed
   failure output for your result.
2. **Fix.** Keep the owner's claim through publication: after the commands, set `active` to
   `{ runner_pid: ownPid, child_pid: null, phase: 'publishing', ... }` instead of `null`; compute the after-run manifest
   outside the lock; then acquire the admission lock (the owner must not give up after the 60 s admission wait while a
   live holder is admitting: keep waiting, or otherwise justify the behavior), write the verification file, clear the
   active state, release the lock. `checkEvidence` and the output can run after the release. Commands never run under the
   lock. Make sure `runInProgress` treats the `publishing` claim as a live owner and that an owner which dies before
   publishing is still recovered by the resume path (all results complete, nothing executes, evidence published).
3. **Tests.** Keep or add focused coverage in `tests/verify-run.test.mjs` for recovery when the owner died while
   `publishing` (state left with a dead runner PID): the retry resumes, executes nothing and publishes. Run
   `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` and report exact counts.
4. **Docs.** If the described admission behavior changes, update the existing F001 admission paragraphs in
   `plugin/docs/WORKFLOW.md` and `docs/USER_WORKFLOWS.md` in one or two sentences; no other docs.

**Ownership:** `tools/workflow/verify-run.mjs`, `tools/workflow/plugin-runtime.mjs` (hold wiring only),
`tests/verify-run-race.test.mjs`, `tests/verify-run.test.mjs`, `plugin/docs/WORKFLOW.md`, `docs/USER_WORKFLOWS.md`.
Do not commit, push or edit the audit.

**Return:** files changed, the failing-first output (test name, assertion and observed statuses), the fix summary, the
focused run counts, and any limitation.
