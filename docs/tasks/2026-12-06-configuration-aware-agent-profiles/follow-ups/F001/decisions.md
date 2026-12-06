# F001 decisions

These are coordinator choices, not user decisions. No questions were put to the user in this round: the
request settles the scope. Numbering continues from the parent task's `decisions.md` (D-28).

- **D-29: F1 is enforced on new events only.**
  - The worker state keeps the runtime IDs it has retired.
  - The recorder refuses a replacement result, or a replacement dispatch, that names a retired ID, before
    anything is written.
  - The rule is not applied when stored records are replayed. A history that already contains this shape
    stays readable, renders and reports, as the request requires.
- **D-30: telemetry is attributed per runtime ID, never by time.**
  - Observations belong to a dispatch only when its runtime ID is used by exactly one dispatch in the whole
    task. The whole task counts, not just the export scope, so follow-up exports are covered.
  - An original call and its resumes share one runtime row. Their observed values are unknown (null), and
    the shared values appear once in `dispatch_shared_runtime`.
  - Record times, record order and lifecycle activation counts are not used to split a row. They are not
    proof of which run produced a request, and a recorded resume may never have run.
- **D-31: hook-sent values stay with the Agent call.**
  - The hook reads `requested_model` and `requested_effort` only from Agent/Task PostToolUse input, which
    is the call of the single new or replacement dispatch for that runtime ID.
  - That dispatch keeps its sent values when it shares the ID with resumes.
  - When several non-resume dispatches share an ID (historical F1 data), the sent values are unknown.
- **D-32: unjoined dispatches show unknown, not "not observed".**
  - A dispatch with no runtime ID, or with no observed row, now shows null observed values and
    `unknown (no attributable telemetry)`.
  - "Not observed" remains for an attributable row that carries no such value.
- **D-33: the tests settle the field names.**
  - W-tests wrote the regressions first. They fix `observation_attribution`, the
    `dispatch_shared_runtime[].observed` nesting, an always-present (possibly empty) array, and the
    Markdown heading.
  - The implementer brief was aligned to them before dispatch (agents/028).
- **D-34: five superseded report assertions are updated by W-tests after the fix.** Before the fix, those
  existing tests asserted the shared-copy behavior.

## Review dispositions (agents/030-reviewer-f001-result.md; F001 repair round 1)

- **D-35. m1 accepted.**
  - The retired-ID check in `enforceRuntimeIdentity` applies to every non-`new` dispatch, resumes included.
    A resume can therefore no longer reinstate a retired ID after a replacement whose result lacked an ID.
  - W-impl-a owns the code; W-tests adds the fixture.
- **D-36. m2 accepted.**
  - A resume is never attributable, even when it is the only dispatch with a recorded runtime ID: it
    continues an earlier run on the same row. Its observed values are null and its comparisons unknown.
  - If the other users of that runtime ID are unknown, the resume is `shared_runtime`, with the row
    reported once in `dispatch_shared_runtime`.
  - W-impl-b owns the code; W-tests adds the fixture.
- **D-37. m3 accepted in part.**
  - A dispatch without a runtime ID cannot be joined to hook events, so its hook-sent values are null and
    its sent comparisons read `unknown (no attributable telemetry)`.
  - A resume keeps "nothing sent". This comes from the mechanism, not from an observation: SendMessage
    carries no model or effort parameter (evidence/001). AUDIT.md now states this exception explicitly.
  - W-impl-b owns the code and docs; W-tests updates the pinned wording.
- **D-38. m4 accepted in part.**
  - The sentence is already in `plugin/docs/AUDIT.md:54-55`; the reviewer read lines 52-53.
  - The sentence is extended to say that the rule covers resumes and applies to configured and
    unconfigured tasks (W-impl-b).
- **D-39. Optional `dispatch-profile` hardening not taken.** The suggestion was to return
  `replacement-required` for a historically contaminated worker. It is outside this round's scope, which
  leaves dispatch-profile decisions unchanged. It is listed as a limitation.

## Re-review dispositions (agents/034-reviewer-rereview-result.md; F001 repair round 2, the last allowed)

- **D-40. n1 accepted (wording only).**
  - Three report strings in `audit-report.mjs` now say "used by several dispatches or by a resume". They
    are the section paragraph, `SHARED_NOTE` and the shared-table intro.
  - They matter because a lone resume's runtime ID also produces a shared entry. The audit text must
    stay factual.
  - Owner: W-impl-b.
- **D-41. The lone-resume entry without a row is kept, and its values stay all-null.**
  - It records that the resume's runtime ID was seen in the records but has no telemetry row.
  - Removing it would hide that the ID exists.
  - No behavior change.
