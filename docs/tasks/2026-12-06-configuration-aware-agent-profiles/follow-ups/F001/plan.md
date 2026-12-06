# F001 plan

This plan was written by the coordinator. It is a bounded correction, so there is no planner or critic cycle.
The agreed model, effort and turn-limit behavior does not change.

## Findings

### F1. A replacement result can reuse the old runtime ID

**Root cause (from reading the code):**
- In `tools/workflow/task-record.mjs`, `stateFor` (dispatch branch) builds the new worker state as
  `{ ...event, ... }`. A replacement recorded with `runtime_id: null` therefore discards the prior
  `runtime_id`.
- The result branch only compares the result's runtime ID with `worker.runtime_id`, which is now null.
  A completed replacement result carrying the original runtime ID is accepted.
- The dispatch-time check at :293 catches the old ID only when it is supplied on the dispatch itself.

**Fix (W-impl-a):**
- The worker state keeps the runtime IDs it has retired: earlier IDs from before each replacement,
  accumulated, and never cleared by a resume or a result.
- New-event-only enforcement (so historical records stay readable) rejects:
  - a result for a replacement dispatch whose `runtime_id` is one of the worker's retired IDs;
  - a replacement dispatch that supplies a retired ID.
- The rejection happens before the record file and views are written.
- A legitimate resume after the replacement must name the replacement's own ID, as before.
- The logical worker ID and role are unchanged. A replacement result with a new ID is accepted.
- Historical records are not re-validated under this rule. Replay must not throw for an already stored
  record of this shape.
- `workerState` exposes the retired IDs (additive) for the runtime and tests.

### F2. Shared runtime telemetry is copied into each dispatch row

**Root cause:**
- In `tools/workflow/audit-report.mjs`, `dispatchProfiles` joins agent rows by runtime ID. It copies the
  row's observed models, request effort, stop-hook effort, request count and hook-configured values into
  every dispatch with that runtime ID, including resumes that never ran.
- The observed comparisons are then computed from those copied values.
- Sharing is also computed only among in-scope dispatches. A follow-up export can therefore treat a
  resume as the sole user of a runtime ID that an earlier dispatch also used.

**Fix (W-impl-b):**
- Observations can be attributed to a dispatch only when its runtime ID is used by exactly one dispatch
  in the whole task, regardless of export scope. The original dispatch and all its resumes share one
  runtime ID, so none of them is attributable.
- Recorded dispatches and results never establish which model or effort ran. Timing, record order and
  lifecycle counts are not used to split a shared row.
- **Attributable dispatch:** the current `observed` arrays, request count and comparisons are kept as they
  are.
- **Shared runtime:**
  - The per-dispatch `observed.models`, `request_efforts`, `stop_hook_efforts` and `requests` are null,
    and `hook_configured` is null. Null means unknown; an empty array still means joined but nothing seen.
  - The observed comparisons read `unknown (shared runtime telemetry)`.
  - The shared values are reported once in a new top-level `dispatch_shared_runtime` array in the JSON,
    and a "Shared runtime telemetry" Markdown table. Each entry has the runtime ID, its dispatch IDs,
    the merged values and the request count counted once.
  - Each dispatch row adds an `observation_attribution` value: `dispatch`, `shared_runtime` or `not_joined`.
- **Hook-sent values:** these come only from Agent/Task PostToolUse input, which is the Agent call itself.
  They stay attributed to the single new or replacement dispatch of a shared runtime ID. When several
  non-resume dispatches share an ID (historical F1 data), the sent values are unknown too.
- **No runtime ID, or no observed row:** observed values are null and the comparisons read
  `unknown (no attributable telemetry)`. The existing notes stay.
- **Unchanged:**
  - configured, to-send and installed values;
  - the gating (the section appears only with profile evidence);
  - CSV, `--all` and `--saved`.
- `plugin/docs/AUDIT.md`: update the report paragraph to describe attribution and the shared table.

## Regressions (W-tests; written first and shown failing on the unchanged code)

**`tests/profile-record.test.mjs`, F1**, through the normal recorder (`runtime record`):
1. A configured task with a real committed config change to the planner's effort, followed by `resume`.
2. `dispatch-profile` returns `replacement-required`. The replacement is recorded with a null runtime ID.
3. A completed result with the old runtime ID is rejected. The records, `status.md` and
   `agents/execution.md` are byte-identical before and after.
4. A corrected result with a new ID is recorded, the worker ID is retained, and a resume with the new ID
   is still accepted.
5. Historical compatibility: an already stored record set with this shape still reads and renders.

**`tests/profile-report.test.mjs`, F2**, through the JSON and Markdown views:
1. A resume that never runs.
2. A completed resume with telemetry only for the original call.
3. A single-dispatch call with attributable telemetry. Its values and comparisons are kept.
4. Shared request counts appear once: the per-dispatch count plus the shared counts equal the row total.
5. A follow-up-scoped export of a resume whose runtime ID is shared with an earlier dispatch.

## Ownership

| Worker | Files |
| --- | --- |
| W-tests | `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs`, `tests/runtime-fixtures.mjs` (only if a helper is needed) |
| W-impl-a | `tools/workflow/task-record.mjs` |
| W-impl-b | `tools/workflow/audit-report.mjs`, `plugin/docs/AUDIT.md` |
| W-reviewer | read-only |
| Coordinator | the audit, `docs/WORKFLOW_CONFIG_CONTRACT.md` and `docs/USER_WORKFLOWS.md` if the report wording there needs alignment, and the PR body |

## Checks

- **Before the fixes:** scoped runs of the two test files show the new regressions failing (reproduction
  evidence).
- **During repairs:** scoped `node --test` on the affected files.
- **Stable snapshot:** a `runtime fingerprint --manifest`, then one full `npm run check` by the coordinator,
  the only check runner.
- The reviewer gets the actual results.

## Sequence

1. W-tests writes the failing regressions; the coordinator saves the reproduction log.
2. W-impl-a and W-impl-b fix in parallel. Their files are disjoint.
3. W-tests runs the scoped tests on the integrated code.
4. Freeze, full check and W-reviewer.
5. Repairs if needed, at most two rounds.
6. Outcome, reports, commit, draft, push, CI, ready.
