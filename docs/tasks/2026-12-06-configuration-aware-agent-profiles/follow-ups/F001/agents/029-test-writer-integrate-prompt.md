Resume as W-tests for F001. Both fixes are integrated, and the writers have finished. Update the superseded assertions, then run the scoped checks.

**Changed facts:**
- **F1:** see `follow-ups/F001/agents/027-implementer-a-f1-result.md`. `task-record.mjs` now keeps `retired_runtime_ids` and has a new-event-only `enforceRuntimeIdentity`. `profile-record` reports 34/34.
- **F2:** see `follow-ups/F001/agents/028-implementer-b-f2-result.md`.
  - `audit-report.mjs` now provides `observation_attribution`, a `dispatch_shared_runtime` list that is always present when the dispatches section exists, nulls for unknown values, the `unknown (...)` comparisons and a "### Shared runtime telemetry" table.
  - The "shared with" note now reads "runtime ID shared with … ; telemetry is reported once under Shared runtime telemetry, not split by dispatch or time".
  - `profile-report` reports 28 tests, 22 pass, 6 fail. All six failures are old-behaviour assertions.

**Ownership:** `tests/profile-report.test.mjs`. Also `tests/profile-record.test.mjs` and `tests/runtime-fixtures.mjs`, only if needed.

## Assignment

1. **Update the six superseded assertions** listed in 028 to the new required behaviour (plan F2; decisions D-30 to D-32 in `follow-ups/F001/decisions.md`):
   - (:217) the top-level key list;
   - (:231) separate columns;
   - (:252) comparisons;
   - (:289) missing telemetry;
   - (:308) a resume shares its worker row;
   - (:333) the hook-time configured note.

   **Rules:**
   - Do not weaken them. Where the old test checked a value that is now shared, assert that the value appears in the `dispatch_shared_runtime` entry instead. That applies to the model, effort, request count 2 and `hook_configured` including `opus`.
   - Assert that the per-dispatch values are null or unknown.
   - Keep each test's original intent. For example, the hook-time configured note must still be tested on an attributable single-dispatch case, so add that scenario if needed.
   - State each change in your report.
2. **Run the scoped checks**, as the only runner. Nobody else is editing.
   - `node --test tests/profile-record.test.mjs tests/profile-report.test.mjs`
   - `node --test tests/outcome-record.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/workflow.test.mjs`. These cover report and recorder callers outside the profile files. If one of them takes too long, say so and give its counts.
3. Do not run the full suite. The coordinator will run it on the frozen snapshot.

**Return:**
- the changes per test;
- the exact commands and their counts;
- any failure, with its actual output.
