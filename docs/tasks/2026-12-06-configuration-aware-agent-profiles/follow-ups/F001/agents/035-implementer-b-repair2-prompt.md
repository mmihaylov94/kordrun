Resume as W-impl-b for F001 repair round 2, the last allowed. Wording only. Change only `tools/workflow/audit-report.mjs`.

Read finding n1 in `follow-ups/F001/agents/034-reviewer-rereview-result.md` and dispositions D-40 and D-41 in `follow-ups/F001/decisions.md`.

## The problem

A lone resume now produces a shared entry, but three strings still say the runtime ID is used by "several dispatches". Fix each one:
- **The section paragraph (about :309):** say that a runtime ID used by several dispatches, or by a resume, is reported once under Shared runtime telemetry.
- **`SHARED_NOTE` (about :585):** start it with "one runtime row used by several dispatches or by a resume; …".
- **The shared-table intro (about :336):** "Each runtime row below is used by several dispatches or by a resume. …".

## Constraints

- No behavior change. Keep the lone-resume entry when it has no row (D-41).
- Do not run tests. The coordinator runs the checks.
- Before you change a string, check whether any test asserts the exact old text. Search `tests/` for "several dispatches" and for the `SHARED_NOTE` text. If a test does, report it and do not edit the test.

**Return:** the changes with line references, and the search result.
