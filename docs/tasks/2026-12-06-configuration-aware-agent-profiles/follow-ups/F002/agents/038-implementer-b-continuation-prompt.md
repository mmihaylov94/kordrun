Resume as W-impl-b for follow-up F002 of the same task and fix finding G1. You own `tools/workflow/audit-report.mjs` and `plugin/docs/AUDIT.md`.

**Read:**
- `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F002/plan.md` (G1);
- `follow-ups/F002/decisions.md` (D-42 to D-46);
- the reproduction from W-tests: `follow-ups/F002/agents/037-test-writer-continuation-result.md` and `follow-ups/F002/evidence/001-reproduction.log`. The `F002 ...` tests in `tests/profile-report.test.mjs` define the expected shape.

**The defect.** `dispatchProfiles` decides attribution from dispatch records only. An automatic continuation is a second SubagentStart under the same runtime ID, with no dispatch record (parent evidence/002, O6). Its requests are treated as the original dispatch's observations, and its model and effort are compared as "matches".

## Required behavior

- **Task-wide activations.**
  - `exportReport` passes the unwindowed task events and the original task bindings into `dispatchProfiles`, as separate parameters, for example `lifecycleEvents` and `lifecycleBindings`. The existing windowed `events` and `agents` rows stay as they are, for request counts and observed values.
  - For each runtime ID, count the distinct SubagentStart hooks (by `event_id` when present) in sessions bound to this task.
  - Take the larger of that count and the sum of `activations` over the export's agent rows for that ID. The rows cover preserved sessions whose raw events are absent locally.
- **Attribution.** A runtime ID with more than one activation is `shared_runtime`, even with a single non-resume dispatch.
  - The observed values, `requests` and `hook_configured` are null.
  - The observed comparisons read `unknown (shared runtime telemetry)`.
  - Keep the existing rules for several dispatches, resumes and `not_joined`.
- **Hook-sent values (D-44).** Keep them attributed to the single non-resume dispatch, as today.
- **Dispatch items.** Add `lifecycle_activations`: the task-wide count, or null when no SubagentStart was observed and no row reports any.
  - When it is null or 0 and the dispatch is otherwise `dispatch`, keep `dispatch` and add the note "no lifecycle evidence; an automatic continuation cannot be ruled out" (D-45).
  - When it is greater than 1 with a single dispatch, the note says "N activations under one runtime ID (for example an automatic continuation); telemetry is reported once under Shared runtime telemetry, not split by activation or time".
- **Shared entries.**
  - Emit an entry for a runtime ID with several dispatches, any resume, or more than one activation, when at least one of its dispatches is in scope.
  - Add `activations` (task-wide) to each entry. `requests` and the other values still come from the windowed rows, counted once.
  - Update `SHARED_NOTE` to cover several activations.
- **Markdown.**
  - The "Shared runtime telemetry" table gets an "Activations" column.
  - The section paragraph mentions that several activations under one runtime ID, such as an automatic continuation, are reported once and not split.
- **AUDIT.md.** In the report paragraph, add a sentence on the activation rule, the task-wide count with windowed requests, and the missing-lifecycle note.
- **Never:**
  - assign requests to activations by timing;
  - create a dispatch record;
  - change CSV, `--all`, `--saved`, the gating, or the profile or recorder behavior.

Run only `node --test tests/profile-report.test.mjs`.
- All `F002` tests should pass.
- If an older test now fails because its fixture has two SubagentStart events for one dispatch, list it with its actual output. Do not edit tests; W-tests will update them.

**Return:**
- the change summary with line references;
- the command and its counts;
- any failing older tests;
- any limitation.
