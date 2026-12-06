Repair round 2 (the last one) for W-impl-a. Review: agents/023-reviewer-round2-result.md; dispositions: decisions.md
D-07. Your rows: R2-1, R2-2, R2-3, R2-4, R2-5, R2-6, and the OV-21 part of R2-10. Change nothing else.

Ownership for this round: tools/workflow/{task-record,project-context,plugin-runtime,ci-inventory}.mjs;
plugin/docs/WORKFLOW.md; plugin/skills/{task,bug,follow-up,ci}/SKILL.md; tests/override-runtime.test.mjs,
tests/ci-inventory.test.mjs, tests/config-runtime.test.mjs, tests/verification.test.mjs. W-tests is working at the
same time on tests/dayflow-live.test.mjs, tests/dayflow-equality.test.mjs, tests/legacy-cli.test.mjs, a new
historical-resume test and package.json: do not edit those.

- R2-1: a `config/NNN-resolution.json` left behind by a killed process (no record references it) must not block
  resume or a different retried override. Set it aside under a name that keeps the bytes (for example
  `config/NNN-resolution.orphaned-<k>.json`) or otherwise prove-and-skip; never silently delete; keep every existing
  hash check and the fingerprint/record validation passing with the set-aside file present. Apply the same to
  appendConfigResolution. Regression test that creates the kill state directly.
- R2-2: WORKFLOW.md: `/task/delivery_mode` accepts only `local-commit`.
- R2-3: task, bug, follow-up skills: overrides are recorded only for configured tasks; on exit 3 `not-configured`,
  follow the instruction manually (a local-only instruction means stop before any push or PR) and tell the user the
  runtime did not record it; list model and effort changes among the recordable kinds.
- R2-4: ci skill and WORKFLOW.md: applicability also covers a push trigger that lists the task branch.
- R2-5: for a workflow the scanner cannot parse, a job decision may name any job key (reason required); keep the
  refusal for parseable files; test.
- R2-6: verify's JSON precondition for a machine-local failure gets its own code (for example
  `machine-local-invalid`); keep the machineLocal flag through validateInWorktree; test.
- R2-10 (OV-21): assert the delivery was recorded, and use a protocol-valid order of events.

Scoped tests only; no commit or push. Report per finding with file:line, deviations, scoped commands and counts.
