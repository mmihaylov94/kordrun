# F002 plan

This plan was written by the coordinator. It is a bounded correction, so there is no planner or critic cycle.
Profile behavior and replacement-ID validation are not changed; they are only regression-verified.

## Finding G1: an automatic continuation is attributed to the original dispatch

**Cause.** `dispatchProfiles` in `tools/workflow/audit-report.mjs` decides attribution only from dispatch records.
A runtime ID used by one non-resume dispatch is treated as `dispatch`, even when lifecycle evidence shows two
activations: two SubagentStart hooks for that agent ID. The second can be an automatic continuation with no
dispatch record (O6). The continuation's requests then appear as the dispatch's observations, and its model and
effort are compared as "matches".

**Fix (W-impl-b):**
- **Lifecycle activations.** For each runtime ID, count the distinct SubagentStart hooks across the task's
  bound sessions. The count must come from task-wide lifecycle evidence, not from the follow-up export window.
  - Pass the unwindowed task events and the task's bindings into `dispatchProfiles`, separately from the
    windowed events and rows used for request counts.
  - Use the larger of that raw count and the `activations` of the cumulative agent rows. The rows matter for
    preserved sessions whose raw events are absent locally.
- **Attribution.**
  - A runtime ID with more than one observed activation is shared runtime telemetry. Its dispatch is
    `shared_runtime` even when it is the only dispatch.
  - Observed models, request and stop-hook effort, the request count and `hook_configured` are null.
  - The observed comparisons read `unknown (shared runtime telemetry)`.
  - Requests are never assigned to an activation by timing.
  - No dispatch record is created.
- **Hook-sent values.** The original Agent call's PostToolUse values stay attributed to the single non-resume
  dispatch (D-31). They are kept when the extra activations come from automatic continuations.
- **Shared entry.**
  - `dispatch_shared_runtime` gets an entry for a runtime ID with several dispatches, any resume, or several
    activations.
  - It carries `activations` (task-wide count) and `requests` from the export's rows. In a follow-up export
    those rows are within the window, so request counts stay windowed and are counted once.
  - The note says that multiple activations under one runtime ID, such as an automatic continuation, are not
    split.
- **Dispatch rows.** Each row gets a `lifecycle_activations` value: the task-wide count, or null when no
  lifecycle evidence exists.
  - When it is 0 or null and the row is otherwise attributable, the row stays `dispatch`. A note says that no
    lifecycle evidence was available to rule out a continuation, so this is a limitation.
  - Exactly one activation keeps the current attribution.
- **Markdown.** The shared table shows the activation count. The section's introductory sentence mentions
  automatic continuations.
- **AUDIT.md.** Add a sentence to the report paragraph.

## Regressions (W-tests; written first and shown failing on the unchanged code)

`tests/profile-report.test.mjs`, through the normal report path, JSON and Markdown:

1. **(a) Automatic continuation.** One recorded `new` dispatch (configured, `profile_evidence`) with a partial
   result. Two SubagentStart/SubagentStop pairs under its runtime ID. The original Agent call's PostToolUse
   with `requested_model` and `requested_effort`. API request telemetry only after the second start.
   - **Expected:** `shared_runtime`; null observed values, request count and `hook_configured`; unknown
     comparisons; the sent values kept.
   - **Expected:** one `dispatch_shared_runtime` entry with `activations` 2 and the request count once.
   - **Expected:** the Markdown has no model or "matches" in the dispatch row, and the shared table shows the
     count.
2. **(b) Single activation** (one start/stop pair with requests): still `dispatch`, with its values and
   comparisons.
3. **(c) Recorded resumes:** still shared. The existing F001 tests remain; add `activations` where needed.
4. **(d) Follow-up window.**
   - The original activation is before the round, and the continuation's activation and requests fall inside
     the window. The dispatch in scope is a resume recorded inside the round, or the original new dispatch if
     that is the only option.
   - The runtime is still `shared_runtime` with `activations` 2.
   - The window's request count includes only in-window requests, and the earlier requests are not counted.
   - Use the harness's follow-up support. If a new in-scope dispatch is impossible without manufacturing a
     record, cover the window with a resume recorded in the round, and state this.
5. **(e) Request count not counted twice:** per-dispatch counts plus shared counts equal the row total.

## Checks

- **Before the fix:** scoped `node --test tests/profile-report.test.mjs` shows failures. The coordinator
  saves the reproduction log.
- **After the fix:** scoped profile-report and profile-record runs, plus `tests/outcome-record.test.mjs` and
  `tools/workflow/agent-audit.test.mjs`.
- **Stable snapshot:** a manifest, then one full `npm run check` by the coordinator alone. Nothing else may
  run during it, because F001 round 0 showed load-related timeouts.
- **Independent review:** W-reviewer, with the actual results.

## Ownership

| Worker | Files |
| --- | --- |
| W-tests | `tests/profile-report.test.mjs` |
| W-impl-b | `tools/workflow/audit-report.mjs`, `plugin/docs/AUDIT.md` |
| W-reviewer | read-only |
| Coordinator | the audit, a sentence each in contract §15, USER_WORKFLOWS and the roadmap, the PR description |
