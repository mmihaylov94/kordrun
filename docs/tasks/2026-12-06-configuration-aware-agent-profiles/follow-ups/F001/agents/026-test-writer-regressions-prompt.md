Resume as W-tests for follow-up F001 of the same task. The user reported two audit defects. Write failing regressions first; do not change production code.

- **Plan:** `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F001/plan.md`. Read the F1 and F2 sections and the regression list.
- **Request:** `follow-ups/F001/prompt.md`.

**Ownership:**
- `tests/profile-record.test.mjs`
- `tests/profile-report.test.mjs`
- `tests/runtime-fixtures.mjs`, only to add a helper; do not change the existing helpers' behavior.

Nobody else is editing yet. W-impl-a (`task-record.mjs`) and W-impl-b (`audit-report.mjs`) start only after you return.

## F1. A replacement result reuses the old runtime ID

Test this through the normal recorder (the `runtime record` path your existing `profile-record` tests use):
1. Set up a configured task in which the planner has a finished dispatch with a known runtime ID.
2. Commit a real config change to the planner's effort, then run `runtime resume`, so a new config-resolution record exists.
3. Run `dispatch-profile`. It returns `replacement-required`.
4. Record the replacement dispatch with `runtime_id: null` and the generated reason verbatim.

**Assert:**
- A completed result carrying the old runtime ID is rejected with a non-zero exit. `records/`, `status.md` and `agents/execution.md` are byte-identical before and after the attempt.
- A result with a new runtime ID is then accepted. The worker keeps its logical ID.
- A later resume naming the new ID is accepted. A resume naming the old ID is rejected.
- Also reject a replacement dispatch that supplies the old ID directly. This is already enforced, so keep it covered.
- **Historical readability:** write stored records directly in which a replacement result already carries the old ID, the way the existing historical-compatibility tests do. Read and render them with `--render` or a read, and assert this succeeds. That shape must stay readable.

## F2. Shared runtime telemetry appears as a dispatch observation

Use the report path your `profile-report` tests use, with the JSON and Markdown outputs. Cover:
- **(a) A resume that never runs.** The original new dispatch has telemetry with a model, a request effort and requests. A recorded resume has the same runtime ID and no telemetry of its own; record a result for it or leave it unfinished, whichever the existing harness supports.
  - **Expected, JSON:** for both dispatches, `observed.models`, `request_efforts`, `stop_hook_efforts` and `requests` are null, and `observation_attribution` is `shared_runtime`.
  - **Expected, comparisons:** `observed_model` and `observed_effort` read `unknown (shared runtime telemetry)`.
  - **Expected, shared entry:** a top-level `dispatch_shared_runtime` entry lists the runtime ID, both dispatch IDs, the model, the effort and the request count.
  - **Expected, Markdown:** it shows "unknown" for those dispatches and has a "Shared runtime telemetry" table. It must not show the original model, or "matches", in the resume's row.
- **(b) A completed resume, with telemetry only for the original call.** Same expectations as (a).
- **(c) A single-dispatch call with attributable telemetry** (its runtime ID is used by no other dispatch). Observed values and comparisons are as today, for example `consistent (alias family)` and `matches`, and `observation_attribution` is `dispatch`.
- **(d) Requests are not counted twice.** The sum of non-null per-dispatch `observed.requests` plus the `dispatch_shared_runtime` request counts equals the observed agent rows' total `api_request_count`.
- **(e) A follow-up-scoped export** (`--follow-up`) of a resume recorded inside the follow-up, whose runtime ID was first used by a dispatch before the follow-up. It must be `shared_runtime`, not attributed.
- **(f) Hook-sent values for the new dispatch of a shared runtime ID** stay attributed. A resume shows "nothing sent".
- **(g) No runtime ID, or no observed row.** Observed values are null, comparisons read `unknown (no attributable telemetry)`, and `observation_attribution` is `not_joined`. Adjust any existing assertion that expects `not observed` for these cases only if it conflicts; say which ones you changed.

## Assignment

1. Add these tests and give them a clear F001 prefix.
2. Run only `node --test tests/profile-record.test.mjs tests/profile-report.test.mjs` on the unchanged production code. The new tests should fail for the reported reasons; existing tests should still pass.
3. Do not run the full suite.

**Return:**
- the test names;
- the exact command and its summary counts;
- for each new failing test, the actual assertion failure (actual vs expected), as reproduction evidence;
- any existing assertions you changed, and why.
