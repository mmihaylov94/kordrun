Resume as W-impl-b for F001 repair round 1. You own `tools/workflow/audit-report.mjs` and `plugin/docs/AUDIT.md`.

Read the review findings m2, m3 and m4 in `follow-ups/F001/agents/030-reviewer-f001-result.md` and the dispositions D-36 to D-38 in `follow-ups/F001/decisions.md`.

## m2 (D-36): a resume is never attributable

- A resume is never `observation_attribution: 'dispatch'`, even when it is the only dispatch with that recorded runtime ID. It continues an earlier run on the same row.
- **Attribution for a resume:**
  - With no runtime ID, or no row: `not_joined`.
  - Otherwise: `shared_runtime`, with null observed values and `unknown (shared runtime telemetry)`.
- **Shared entries:** emit a `dispatch_shared_runtime` entry for a runtime ID used by more than one dispatch, or by any resume. A resume whose original dispatch never recorded the ID still gets its row reported once there.

## m3 (D-37): sent values for a non-resume dispatch without a runtime ID

- Set `sent` to `{ models: null, efforts: null, agent_call_observed: null }`.
- The sent comparisons read `unknown (no attributable telemetry)`, and the Markdown "Sent (hook)" cell reads "unknown".
- A non-resume dispatch that has a runtime ID but no row keeps the current behaviour: empty values and "not observed". The hook could have seen that agent ID, so "not observed" is a real negative there.
- A resume keeps "nothing sent" and `RESUME_SENDS_NOTHING`.

## AUDIT.md

- **For m3**, state the exception in the report paragraph: "nothing sent" for a resume follows from the mechanism, because SendMessage carries no model or effort parameter. It is not an observation.
- **For m2**, state that a resume is never attributed.
- **For m4 (D-38)**, extend the F1 sentence at :54-55 to say that the rule covers resumes as well as replacements, and applies in configured and unconfigured tasks.

W-impl-a is editing `task-record.mjs` in parallel. W-tests updates the tests.

**Do not run tests.** The coordinator runs the scoped checks after all writers join.

**Return:** the changes, with line references.
