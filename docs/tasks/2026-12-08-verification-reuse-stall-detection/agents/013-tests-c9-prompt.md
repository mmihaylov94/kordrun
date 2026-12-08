# D013 — resume W-tests: tests for decision C9

Implementer A is adding, in parallel, the CI-readiness device gate in `tools/workflow/ci-readiness.mjs` (decision C9,
`plan/006-decisions.md`). Settled interface is in `agents/012-impl-a-c9-prompt.md` (reason codes and effects:
`device-failed` blocked, `device-blocked-environment` blocked, `device-incomplete` pending; no `device_status` →
unchanged behavior).

Add cases in a new `describe`/test block in `tests/ci-readiness.test.mjs` (that file is added to your ownership for
this dispatch; do not edit existing assertions there), following the file's existing bundle/fixture patterns: one per
status (`failed`, `blocked-environment`, `incomplete`, `passed`, `not-applicable`) and one for a check output without
`device_status`. Run `node --test tests/ci-readiness.test.mjs` once after Implementer A's change is present (check for
the string `device-blocked-environment` in the module before running); if it is not present yet, report that and do
not wait in a loop. Report files changed, cases and result.
