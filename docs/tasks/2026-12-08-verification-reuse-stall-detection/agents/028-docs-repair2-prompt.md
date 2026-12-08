# D028 — resume W-docs: APPLY, repair round 2 (N2 and C12)

APPLY mode. Files for this dispatch: `docs/USER_WORKFLOWS.md`, `plugin/skills/test/SKILL.md`, `plugin/docs/AUDIT.md`
(the last two were W-docs-plugin's in D023, which has finished; they are reassigned to you for this dispatch).

1. N2 (`agents/025-reviewer-recheck-result.md`): in the device section of `docs/USER_WORKFLOWS.md`, use the code
   `device.targeted-needs-case` for the targeted requirement (keep `device.scope-needs-case` for empty
   `expanded`/`full`); say "no reused case from inspectable version 2 evidence"; either list every device code from
   `tools/workflow/device-scope.mjs` or introduce the list with "include".
2. C12 (`plan/006-decisions.md`): when `device_acceptance.shared_paths` is declared, `device: null` is checked like
   scope `none` (expansion-required with a baseline that touches shared paths; expansion-unverifiable with no
   baseline); the optional `baseline_review: {reviewer, rationale}` lets a `none` or `targeted` scope pass when no
   baseline exists, never when a shared-path change is observed. Update the user guide, the test skill's "fill
   `device` only when device acceptance applies" sentence (say: in projects that declare shared paths, write a device
   section — at least scope `none` with a reason, and `baseline_review` when there is no prior), and the device
   fields line in `plugin/docs/AUDIT.md`.

Implementer A is implementing C12 in parallel; the field name `baseline_review` and the codes above are settled.
Few, large edits; do not run tests. Report files changed.
