Planner resume: FINALIZE (same worker W-planner; task 2026-12-06-configuration-aware-agent-profiles)

Your draft is agents/003-planner-resume-result.md. Finalize it as plans/001-plan.md content (return
the full final plan as your answer; the coordinator saves it). Keep the draft's structure and reuse it
by reference where unchanged, but the final plan must be self-contained enough for implementers.

Inputs that changed since the draft:
1. User answers: clarifications.md (C1–C4) and decisions.md (D-01..D-06) in the task directory.
   Material changes vs your recommendations:
   - C1/D-01 max_turns: allowed only when the installed maxTurns is verified (integer read from the
     installed definition) and <= configured; warn when lower and record the cap in effect; BLOCK the
     role when installed is higher or unverifiable. Cap is per run, including each resumed run.
   - C2/D-02 model: a configured alias is sent as the Agent `model` parameter (C4 always send). A
     configured full ID is allowed only when the installed definition declares exactly that ID; a
     configured `inherit` only when the installed definition explicitly declares `inherit`; in both
     cases nothing is sent for model and the value is definition-supplied. Otherwise BLOCK the role
     with a diagnostic listing the sendable aliases (sonnet, opus, haiku, fable).
   - C3/D-03 auto-replacement on a changed sendable field, as drafted.
   - C4/D-04 always send model alias and effort on fresh/replacement dispatches.
2. Live evidence: evidence/001-live-runtime-probes.md. Key: per-call alias/effort reached the runtime
   and persisted on resume; resume of the capped planner ran as a new run beyond the earlier 30
   requests (not cumulative); no hook carries turn count/stop reason; the cap result surfaced only
   as a partial Agent result.

Required adjustments to settle in the final plan:
- `requested` must distinguish the mechanism: parameter-sent vs definition-supplied (the user's
  wording: requested_* records settings "actually sent or supplied to Claude through a supported
  mechanism"). E.g. per field `{value, via: "parameter"|"definition"}`, with max_turns always via
  definition (the cap in effect), and model via definition only in the C2 exact-match case. Effort
  is always via parameter for configured tasks. Never record a blocked or not-applied value as
  requested.
- Blocking: define the `dispatch-profile` decision values (e.g. dispatch | resume |
  replacement-required | blocked), exit codes consistent with verify/ci-readiness (0 ok, 1 not ok,
  2 usage/invalid, 3 precondition), and the protocol: a blocked role is not dispatched; the
  coordinator records a checkpoint and reports the diagnostic. Pre-dispatch visibility: start/resume
  `configuration.profiles` should already show per role/field whether it will be sent, definition-
  supplied, warned (lower cap) or blocked, replacing "not applied; installed value used".
- Recorder enforcement: the recorder should recompute (from the latest verified config-resolution
  evidence and the installed definitions of the running artifact) and reject a configured-task
  dispatch whose profile_evidence is for a blocked role or disagrees with the recomputation, so the
  audit cannot claim a value that was not applicable. State how the recorder gets the installed
  definitions (agentsDirectory of the runtime artifact) and how tests inject them.
- Per-run cap on resume: specify when a resume is allowed (e.g. current installed cap equals the cap
  in effect recorded at the worker's fresh anchor and is still <= configured), when a replacement is
  required (cap changed but a fresh dispatch is allowed), and when the role is blocked. Same for a
  definition-supplied model that changed.
- Legacy `profile: {model, effort}` records (including D002–D005 of this task) remain valid and are
  rendered as coordinator-reported/legacy.
- Keep the hook event schema unchanged unless strictly necessary; if the report needs observed request
  effort from api_request events, say which existing stored field provides it.
- Document limitation: whether the running Claude session has reloaded a changed installed plugin
  definition is not verifiable; the installed artifact file is the evidence used.
- Ownership: at most two implementers plus one test writer, disjoint files; name the settled
  interfaces (dispatch-profile JSON, profile_evidence schema) exactly so B and the test writer can
  start in parallel with A.

Do not re-explore broadly; use targeted reads only to confirm lines you cite. Return the full final
plan, numbered acceptance criteria included.
