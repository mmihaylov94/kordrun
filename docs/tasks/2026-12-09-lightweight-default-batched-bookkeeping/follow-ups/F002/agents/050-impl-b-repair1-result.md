Repair round 1 is done: m2 is fixed in code, and the m1 doc changes and the nits are in. As instructed I ran only the new test, and it passes. I did not confirm it fails without the fix. Nothing was committed and the audit was not touched.

**New test:** `verify run: an EPERM from the lock file at publication is retried and the owner publishes (F002 m2)` in `tests/verify-run.test.mjs`.
- It runs verify run in-process with the real `runLine`. The injected `createTaskFile` throws EPERM on the second lock creation, which is the first publication attempt.
- It asserts exit 0, `recorded`, a passing verdict, three lock-creation calls (admission, the failed attempt, the retry), the published evidence, and a released lock.
- Run: `node --test --test-name-pattern="F002 m2" tests/verify-run.test.mjs` gave 1 test, 1 pass, 0 fail.

**m2 (`acquireAdmission` in `verify-run.mjs`):** when the wait is unbounded (publication only), EPERM, EACCES or EBUSY from creating the lock is now polled like an existing lock. Admission, which has the bounded wait and runs before any command, still throws on these errors.

**m1 docs:**
- `plugin/docs/AUDIT.md` now says:
  - `state.json` holds the owner's claim: the runner PID, the child PID while a command runs, then `phase: "publishing"` until the evidence is written.
  - The lock exists during admission and during publication.
  - `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` is test-only, documented next to the admission hold.
- `plugin/skills/test/SKILL.md` now says the owner takes the lock again during publication and keeps its claim, so a call in between gets `run-in-progress`.

**Nits:**
- The `run-in-progress` definitions in `plugin/docs/WORKFLOW.md` and `docs/USER_WORKFLOWS.md` now include a live owner that is publishing and a call being admitted.
- `WORKFLOW.md`'s publication sentence now mentions the 10-minute stale limit on the owner's wait and the polling on a busy Windows lock file.
- I left the two test nits as instructed.

Files changed:
- tools/workflow/verify-run.mjs
- tests/verify-run.test.mjs
- plugin/docs/AUDIT.md
- plugin/skills/test/SKILL.md
- plugin/docs/WORKFLOW.md
- docs/USER_WORKFLOWS.md
