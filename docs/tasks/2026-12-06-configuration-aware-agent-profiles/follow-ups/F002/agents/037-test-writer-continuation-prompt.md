Resume as W-tests for follow-up F002 of the same task. Write fail-first regressions for an automatic continuation; do not change production code.

- **Request:** `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F002/prompt.md`.
- **Plan:** `follow-ups/F002/plan.md`. Read finding G1 and the regression list (a)–(e).
- **Background:** the parent's `evidence/002-live-turn-cap-addendum.md`, O6. SubagentStart fired again for the same agent ID with no SendMessage, two `api_request` events followed, then SubagentStop.

**Ownership:** `tests/profile-report.test.mjs` only. Nobody else is editing. W-impl-b starts after you return.

## What to write

Add tests named `F002 ...`, through the same report path as your F001 tests, checking JSON and Markdown.

1. **(a) Automatic continuation.**
   - Records: one configured `kordrun:` dispatch, mode `new`, with `profile_evidence` and runtime ID R, and a `partial` result.
   - Telemetry: two SubagentStart/SubagentStop pairs for R; the original Agent call's PostToolUse for R with `requested_model` and `requested_effort`; and API request telemetry for R only after the second SubagentStart, with a model and effort that would read "consistent" and "matches" today.
   - **Expected:**
     - The dispatch has `observation_attribution` `shared_runtime`.
     - Its `observed.models`, `request_efforts`, `stop_hook_efforts` and `requests` are null, and so is `hook_configured`.
     - Its observed comparisons read `unknown (shared runtime telemetry)`.
     - The sent values from the Agent call are kept and `sent_model` reads `sent as prescribed`. Use what the plan says (D-31): the original hook's values stay visible.
     - It has `lifecycle_activations` 2.
     - `dispatch_shared_runtime` has one entry for R, with `dispatch_ids` equal to that dispatch, `activations` 2 and the request count once.
     - In the Markdown, the dispatch rows show "unknown" and no model or "matches", and the "Shared runtime telemetry" table shows R and the activation count.
2. **(b) Single activation.** One start/stop pair and requests. The dispatch stays `dispatch`, with its observed values and comparisons, and `lifecycle_activations` is 1.
3. **(c) Recorded resumes.** The existing F001 resume tests must keep passing. Add one assertion that a shared entry with a recorded resume carries `activations` as observed.
4. **(d) Follow-up window.** The first activation (start/stop plus 1 request) is before the follow-up round. The continuation's start, requests and stop fall inside the round window.
   - Export with `--follow-up`. The in-scope dispatch must be one recorded inside the round. If the only honest way is a resume recorded in the round, use that, and state it in your report. Do not create a fake dispatch to represent the continuation.
   - **Expected:** `shared_runtime`, with `activations` 2 counted task-wide, while the entry's `requests` counts only the in-window requests.
   - If you can, also show a case where the windowed agent row alone has `activations` 1, so that it is the task-wide count that reveals the earlier activation.
5. **(e) No double counting.** The non-null per-dispatch requests plus the shared requests equal the total `api_request_count` of the agent rows.

## Run

Run only `node --test tests/profile-report.test.mjs` on the unchanged production code. The new tests should fail for the stated reason; older tests should pass.

**Return:**
- the test names;
- the command and its counts;
- the actual failure (actual vs expected) for each failing test;
- any limitation of the fixture, such as the window case.
