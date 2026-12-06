# D033: implementer B (resume): F001 repair round 1 (review D032 m-1, m-2)

Read the review at follow-ups/F001/agents/032-reviewer-result.md and the dispositions at
follow-ups/F001/decisions.md.

In `tools/workflow/ci-readiness.mjs`:
- **m-1:**
  - `validateBundle` must require a non-empty `note` for every inventory workflow with
    `applicable: false`. Use code `bundle-inventory` at `/workflow_inventory/workflows/<i>/note`
    (exit 2).
  - The output must list every run on the intended head of a non-applicable inventory workflow, with
    disposition `not-applicable` and the note. Runs whose workflow name matches no inventory entry get
    `uninventoried`. Add them, for example, as `inventory.other_runs` or extend `matched_runs`; choose
    and report.
  - These listings do not gate. Required and declared checks stay enforced by name, as now.
- **m-2:**
  - Reword the `check-provider-mismatch` message to "no run from provider P on the head".
  - Count same-name rollup CheckRuns that `check_runs` does not attribute separately in
    `providers` (for example `unattributed`).
  - Keep the code and effect unchanged.
- **`plugin/skills/ci/SKILL.md`:** say that a non-applicable workflow needs a note explaining why it
  does not apply.

Ownership: `ci-readiness.mjs` and `plugin/skills/ci/SKILL.md`. The test writer (D034) adds tests in
parallel; do not edit tests. Scoped check: `node --check` plus inline cases. Report the exact output
field names. Budget: about 12 tool calls.
