Resume as W-impl-b for follow-up F001 of the same task and fix finding F2.

**Ownership:**
- `tools/workflow/audit-report.mjs`
- `plugin/docs/AUDIT.md`: only the report and dispatch-profiles paragraph, plus one sentence in the Dispatch
  section for F1: "A replacement's result must carry its own runtime ID; the recorder keeps the worker's
  earlier runtime IDs and refuses a result or replacement that reuses one (historical records stay readable)."

Read these before starting:
- the plan's F2 section: `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F001/plan.md`;
- the reproduction from W-tests: `follow-ups/F001/agents/026-test-writer-regressions-result.md` and `follow-ups/F001/evidence/001-reproduction.log`. The new F001 tests in `tests/profile-report.test.mjs` define the expected shape.

**The defect.** `dispatchProfiles` joins agent rows by runtime ID and copies the row's values into every dispatch with that ID, including resumes that never ran. Those values are the observed models, request efforts, stop-hook efforts, request count and hook-configured values. The observed comparisons are computed from the copies. Sharing is also computed only among in-scope dispatches, which breaks `--follow-up` exports.

**Required behavior:**
- **Attributable dispatch.** A dispatch can have observations only when its runtime ID (from the dispatch or its result) is used by exactly one dispatch across all the task's records, whatever the export scope.
  - Keep its current `observed` arrays, request count, `hook_configured` and comparisons.
  - Set `observation_attribution: 'dispatch'`.
- **Shared runtime ID.** When more than one dispatch uses the runtime ID:
  - Set `observed.models`, `request_efforts`, `stop_hook_efforts` and `requests` to null, and `hook_configured` to null. Keep `requests_label`.
  - Set the observed comparisons to `unknown (shared runtime telemetry)` and `observation_attribution: 'shared_runtime'`.
  - Add a top-level `report.dispatch_shared_runtime` array whenever the dispatches section exists. It is an empty array when nothing is shared, as the W-tests tests expect.
    - Each entry is `{ runtime_id, dispatch_ids (all the task's dispatches with that ID, in record order), in_scope_dispatch_ids, observed: { models, request_efforts, stop_hook_efforts, requests }, hook_configured, note }`.
    - `requests` is counted once from the rows. The note says the values are not split by dispatch or time.
    - Include an entry only when at least one of its dispatches is in scope.
  - Add a "Shared runtime telemetry" Markdown table after the dispatch tables.
  - Never split by timing, record order or lifecycle counts. A recorded dispatch or result does not establish what ran.
- **Hook-sent values.** These come from Agent/Task PostToolUse input, which is the Agent call itself. Keep them attributed to a shared runtime ID's dispatch only when exactly one non-resume dispatch (new or replacement) uses that ID. Otherwise, and for resumes, follow the existing rules: a resume shows nothing sent; otherwise unknown.
- **No runtime ID, or no row.** Set the observed values to null, the comparisons to `unknown (no attributable telemetry)` and `observation_attribution: 'not_joined'`. Keep the existing notes.
- **Markdown.** Null renders as "unknown", not as "not observed". Update the section's introductory sentence to describe the attribution.
- **Unchanged:**
  - configured, to-send and installed values;
  - the gating (no section without profile evidence);
  - CSV, `--all` and `--saved`;
  - every other report field.
- **AUDIT.md.** Describe the attribution and shared-runtime table briefly, matching the code.

W-impl-a is editing `task-record.mjs` in parallel; do not touch it.

**Names and Markdown shape.** Follow the tests:
- the heading matches `/^#{2,4} Shared runtime telemetry/m`;
- each table row has the runtime ID, the dispatch IDs joined by `, `, the models, and the request count in its own cell.

When two non-resume dispatches share an ID, the sent values are null and the sent comparisons start with `unknown`.

Run only `node --test tests/profile-report.test.mjs`. Do not run the full suite.

Five existing tests assert the old shared-copy behavior and will fail after your fix. W-tests will update them after you return, so do not edit the tests. List those failures in your report:
- "configured, to-send, installed-definition and sent values are separate columns";
- "sent, observed-model and effort comparisons ...";
- "missing telemetry is 'not observed'";
- "a resume shares its worker row ...";
- "the hook-time configured values note ...".

All the F001 F2 tests should pass.

**Return:**
- the change summary with line references;
- the command and its counts;
- any limitation.
