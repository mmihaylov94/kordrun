F2 is fixed: a dispatch now gets observations only when its runtime ID belongs to that dispatch alone across the whole task. All seven F001 F2 tests pass. `node --test tests/profile-report.test.mjs` gives 28 tests, 22 pass, 6 fail. That is one more failure than you expected: the extra one also asserts the old report shape, and nothing else regressed. I did not edit any tests or `task-record.mjs`.

## Changes in `tools/workflow/audit-report.mjs`
- **Constants (583–585):** added `UNKNOWN_SHARED`, `UNKNOWN_NONE` and `SHARED_NOTE` (the note that values are not split by dispatch or time and that a recorded dispatch or result does not establish what ran).
- **`dispatchProfiles` (comment just above it, function at 622).** It now returns `{ dispatches, shared }` or `null`.
  - Who uses a runtime ID is worked out from all of the task's dispatch records. The ID comes from the dispatch, or else from its result. The export scope only decides which rows are emitted.
  - **`observation_attribution` (649):**
    - `shared_runtime` when more than one dispatch uses the ID, even if the export has no telemetry row for it.
    - `not_joined` when there is no runtime ID or no row.
    - `dispatch` otherwise.
  - **`dispatch`:** keeps the old values: `observed` arrays, request count, `hook_configured`, comparisons and the hook-configured note.
  - **`shared_runtime`:**
    - `observed.models`, `request_efforts`, `stop_hook_efforts` and `requests` are null, and so is `hook_configured`. `requests_label` stays.
    - The observed comparisons are `unknown (shared runtime telemetry)`.
  - **`not_joined`:** the same nulls, with `unknown (no attributable telemetry)`. The existing join notes stay.
  - **Sent values:**
    - A resume shows `{models: [], efforts: [], agent_call_observed: false}` and the sent comparisons read "not applicable (resume sends nothing)".
    - A non-resume dispatch keeps the hook-sent values when its ID has at most one non-resume user.
    - Otherwise sent values are `{models: null, efforts: null, agent_call_observed: null}` and the sent comparisons read `unknown (shared runtime telemetry)`.
  - **Notes:** the "shared with" note now names every dispatch in the task that uses the ID.
  - **Shared entries:** each is `{ runtime_id, dispatch_ids (record order), in_scope_dispatch_ids, observed: {models, request_efforts, stop_hook_efforts, requests}, hook_configured, note }`. The request count comes once from the rows; it is null when the export has no row. An entry appears only if at least one of its dispatches is in scope.
- **`exportReport` (about 789–795):** sets `report.dispatches` and `report.dispatch_shared_runtime`. The shared list is `[]` when nothing is shared, and both are added only when the dispatches section exists.
- **Markdown:**
  - Null now renders as "unknown". This covers `listText` (289), the request cell, and the "Sent (hook)" cell when the sent values are unknown.
  - The section's introductory sentence now describes the attribution rule.
  - `dispatchMarkdown(dispatches, shared)` (304) adds a "### Shared runtime telemetry" table (335) after the dispatch tables, only when there are entries. Its columns are: runtime ID, dispatches joined by `, `, in scope, models, request effort, stop-hook effort, requests (in their own cell) and hook configured.
- **Unchanged:** configured, to-send and installed values; the gating; CSV, `--all` and `--saved`; all other fields.

## Changes in `plugin/docs/AUDIT.md`
- **Dispatch section (54–55):** added the F1 sentence exactly as given.
- **Report paragraph (about 296–310):** names `dispatch_shared_runtime` and describes the three `observation_attribution` values, the two `unknown (...)` comparisons, the "Shared runtime telemetry" table, how hook-sent values are kept, and that telemetry is never split by timing, record order or lifecycle counts. The degrade, unchanged-exports and preserved-snapshot sentences are kept.

## Failing tests (W-tests to update)
These six all fail on assertions of the old behaviour:
1. "a configured export carries a dispatches array and a Dispatch profiles section…" (:217). This is the extra one. It asserts the exact list of top-level keys, so it fails on the required new key `dispatch_shared_runtime`.
2. "configured, to-send, installed-definition and sent values are separate columns…" (:231). It expects `observed.models` `['claude-sonnet-5-5']` and now gets `null` because the ID is shared.
3. "sent, observed-model and effort comparisons…" (:252). It expects `consistent (alias family)` and now gets `unknown (shared runtime telemetry)`.
4. "missing telemetry is 'not observed'…" (:289). It now gets `unknown (no attributable telemetry)`.
5. "a resume shares its worker row…" (:308). It now gets `unknown (shared runtime telemetry)`.
6. "the hook-time configured values note…" (:333). Its dispatch shares a runtime ID, so `hook_configured` is null and the note is not produced. The hook-configured values for that ID appear once in the shared table instead.

## Limitations
- I ran only the one test file. I did not run `tools/workflow/agent-audit.test.mjs` or the full suite in this round.
- Resumes always show nothing sent in the JSON, even in the rare case of a resume whose runtime ID is used by no other dispatch.
- A shared entry with no row in the export, such as a follow-up window with no in-window telemetry, has null observed values and null `hook_configured`.
