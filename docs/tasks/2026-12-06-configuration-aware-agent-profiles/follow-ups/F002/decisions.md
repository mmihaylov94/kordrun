# F002 decisions

These are coordinator choices, not user decisions. No questions were asked; the request settles the scope.
Numbering continues from F001 (D-41).

- **D-42. Lifecycle activations decide sharing, together with dispatch records.**
  - A runtime ID whose task-wide lifecycle evidence shows more than one activation (distinct SubagentStart
    hooks for that agent ID in the task's bound sessions) is shared runtime telemetry, even with one dispatch.
  - Its per-dispatch observations and observed comparisons are unknown.
  - Requests are never assigned to an activation by timing, and no dispatch record is created for an
    automatic continuation.
- **D-43. The activation count is task-wide; request counts are windowed.**
  - The activation count uses the unwindowed task events, taking the larger of the raw count and the
    cumulative rows' `activations`. A follow-up window therefore cannot hide an earlier activation.
  - Request counts and observed values in a follow-up export still come from the windowed rows, counted once.
- **D-44. The original Agent call's hook-sent values stay visible.**
  - An automatic continuation does not create a new Agent call, so the PostToolUse input belongs to the single
    non-resume dispatch (D-31 unchanged).
- **D-45. Missing lifecycle evidence is reported, not inferred.**
  - When a runtime has no observed SubagentStart, its dispatch stays attributable as before, and a note says a
    continuation cannot be ruled out.
  - Treating every dispatch without lifecycle evidence as unknown would hide all telemetry for incomplete
    captures. The request's rule applies "when lifecycle evidence shows multiple activations".
- **D-46. Scope.** Profile behavior and replacement-ID validation are unchanged and only regression-verified
  through the existing tests. W-impl-a is not dispatched.

## Review dispositions (agents/039-reviewer-f002-result.md; F002 repair round 1)

- **D-47. f1 accepted.** Test (b) asserts `lifecycle_activations === null` when there is no lifecycle evidence
  (W-tests).
- **D-48. f2 accepted.**
  - AUDIT.md names the preserved-session limit: in a follow-up export, an activation that lies outside the
    window and has no local raw events cannot be counted, so the dispatch may stay attributable (W-impl-b).
  - The F002 outcome repeats this limit.
  - The optional direct `dispatchProfiles` test is taken. A single `new` dispatch has two starts in the
    unwindowed lifecycle events, while the windowed row shows one. It is `shared_runtime` with
    `activations` 2. This pins the task-wide rule the request asked about without manufacturing a dispatch
    record (W-tests).

## Recheck disposition (agents/042-reviewer-f002-recheck-result.md)

- **D-49. The cosmetic line wrap in `plugin/docs/AUDIT.md:322-323` is left as is.** It changes no rendered text
  (Markdown joins the lines), and editing it would invalidate the verified snapshot 8e9cad55 for no behavioural gain.
