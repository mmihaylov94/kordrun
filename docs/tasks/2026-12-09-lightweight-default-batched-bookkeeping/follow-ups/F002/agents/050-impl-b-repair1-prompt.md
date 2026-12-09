# D050, W-impl-b (resume): F002 repair round 1

Review D049 (`follow-ups/F002/agents/049-reviewer-publish-result.md`): conditional pass, two minors, three nits. Fix:

- **m1 docs.** `plugin/docs/AUDIT.md` around lines 381-391: the lock is also held during publication; `state.json`
  holds the owner's claim including `phase: "publishing"`; document `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` as test-only next to
  the admission hold. Add "and during publication" to `plugin/skills/test/SKILL.md` around lines 72-74.
- **m2 lock errors at publication.** In `acquireAdmission` (`tools/workflow/verify-run.mjs` around 388-391), when the
  wait is unbounded (the publication path), treat EPERM, EACCES and EBUSY from the lock creation like EEXIST and poll.
  Keep admission (bounded wait) behavior unchanged. Add a focused unit test with injected `createTaskFile` that throws
  EPERM once, then succeeds, and assert the owner publishes (exit 0, `recorded`).
- **Nits.** Update the `run-in-progress` definitions in `plugin/docs/WORKFLOW.md:~279` and `docs/USER_WORKFLOWS.md:~548`
  to include a live owner that is publishing; mention the 10-minute stale limit at `WORKFLOW.md:~290`. Leave the two
  test nits as they are.

Ownership: `tools/workflow/verify-run.mjs`, `tests/verify-run.test.mjs`, `plugin/docs/AUDIT.md`,
`plugin/skills/test/SKILL.md`, `plugin/docs/WORKFLOW.md`, `docs/USER_WORKFLOWS.md`. Do not run the full focused suites
(the coordinator runs them on the final snapshot); run only your new test. Do not commit or edit the audit.
Return: changes, the new test name and its result.
