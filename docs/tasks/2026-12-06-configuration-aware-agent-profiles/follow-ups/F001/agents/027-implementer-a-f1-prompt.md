Resume as W-impl-a for follow-up F001 of the same task and fix finding F1. Change only `tools/workflow/task-record.mjs`.

Read these before starting:
- the plan's F1 section: `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F001/plan.md`;
- the reproduction from W-tests: `follow-ups/F001/agents/026-test-writer-regressions-result.md` and `follow-ups/F001/evidence/001-reproduction.log`.

**The defect.**
- `stateFor`'s dispatch branch builds the worker as `{ ...event, ... }`. A replacement recorded with `runtime_id: null` therefore loses the previous runtime ID.
- The result branch then accepts a completed replacement result that carries the original worker's runtime ID, so both runs appear under one runtime identity.

**Required behavior:**
- **Keep retired IDs.** The worker state keeps every runtime ID it had before a replacement, accumulated across replacements. A resume or a result never clears them. Keep the logical worker ID and role.
- **Reject reuse, for new events only.** A result for a replacement dispatch whose `runtime_id` is a retired ID of that worker is refused. So is a replacement dispatch that supplies a retired ID. The current check only compares with the immediate prior ID.
  - Refuse before the record file and the views are written (`recordTask`).
  - Give a clear message, for example "A replacement result must not reuse a previous runtime ID of <worker> (<id>); record the replacement's own runtime ID."
- **Accept valid work.** A replacement result with a new ID is accepted. A later resume must name that new ID; the existing resume rule already does this once the result has set it.
- **Keep historical records readable.** Do not make `stateFor` throw for an already stored record of this shape. Apply the rule in a new-event-only check, like `enforceProfile` is for configured tasks, and apply it to unconfigured tasks too. `readRecords`, `--render` and `workerState` must keep reading such histories.
- **Expose the retired IDs.** Add them to `workerState` as `retired_runtime_ids`, an additive field.

**Do not change:**
- dispatch-profile decisions;
- profile_evidence;
- the model, effort or turn-limit behavior;
- any other file.

W-impl-b is editing `audit-report.mjs` in parallel. W-tests owns the tests.

Run only `node --test tests/profile-record.test.mjs`. The F001 F1 tests should now pass, and existing tests should still pass. Do not run the full suite.

**Return:**
- the change summary with line references;
- the exact command and its counts;
- any limitation.
