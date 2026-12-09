# D049, W-reviewer (resume): F002 independent review

Follow-up F002 on PR #16: the verify run evidence publication race. Request `follow-ups/F002/prompt.md`, plan
`follow-ups/F002/plan.md`, implementer result `follow-ups/F002/agents/048-impl-b-publish-result.md` (all under
`docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/`). Snapshot fingerprint `4e6ca086256e1f6d062770dbb9fc990f41951bbd27a3d6bb64ee640d84b0069f`; the diff is the
uncommitted change against `1d326cd` in `tools/workflow/verify-run.mjs`, `tools/workflow/plugin-runtime.mjs`,
`tests/verify-run-race.test.mjs`, `tests/verify-run.test.mjs`, `plugin/docs/WORKFLOW.md`, `docs/USER_WORKFLOWS.md`.

Review read-only against the request's acceptance:
1. The owner's claim stays active through publication; under the admission lock a retry sees either a live owner
   (`run-in-progress`) or committed evidence (`already-verified`), with no window in which it allocates a new run or
   resumes a run whose owner is alive.
2. Commands and the after-run manifest stay outside the lock; the lock is always released (including on a write error).
3. Recovery when the owner dies before publishing still works (resume, nothing executes, evidence published), and
   interrupted-run recovery and completed-evidence reuse are unchanged.
4. The owner's unbounded wait for the lock cannot deadlock or wait forever (check `acquireAdmission`/stale rules), and a
   `changed-during-run` path still publishes correctly.
5. The two-process regression is deterministic, asserts one execution and one evidence file, and the test hook is inert
   unless its variable is set.
6. Docs sentences match the behavior.

Return: verdict (pass / conditional pass / fail), findings by severity with file:line evidence, and anything unverified.
The coordinator runs the focused suites on this snapshot in parallel; do not run them.
