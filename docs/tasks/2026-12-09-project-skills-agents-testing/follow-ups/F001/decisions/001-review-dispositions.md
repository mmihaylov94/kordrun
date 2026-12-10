# F001 decision 001: review dispositions (repair round 1 of 2)

Input: [agents/024-reviewer-f001-result.md](../agents/024-reviewer-f001-result.md). Gate open, no blockers.
The coordinator accepts every finding. The owner is W-impl-runtime (resumed, same files as D023).

| Finding | Disposition | Fix |
| --- | --- | --- |
| M1 null-valued description counts as present (F2, and skill descriptions) | Accept | Add one helper used by `inspectAgentDefinition` and `inspectSkill`. A raw description counts as missing when it is empty, `~`, `null`/`Null`/`NULL`, or starts with `#`. It also counts as missing (fail closed) when the raw text starts with `[`, `{`, `!`, `&` or `*`. Quoted values keep the current unquote-and-trim rule. Add the three forms (`~`, `null`, `# TODO`) and a flow/tag form to the agent regressions, plus one skill regression. |
| M2 merge key `<<` hides the flag (F1) | Accept | Add `<<`, `'<<'` and `"<<"` at the start of a line to OPAQUE_KEY. Add both reviewer forms to the `undetermined` cases. Name the merge key in WORKFLOW.md. |
| m1 escape check wording | Accept | WORKFLOW.md: "a double-quoted key with an escape at the start of a line". |
| m2 multi-line plain description excluded | Accept as documented behaviour | Keep the parser unchanged, because joining plain continuation lines would widen the generic parser used for built-in profiles. Document that the description must be on the key line or in a `>`/`|` block. Otherwise the agent or skill is excluded as `description-missing`, which is fail closed. |
| m3 other parser users not run locally | Accept | The S5 rerun adds tests/dispatch-profile.test.mjs and tests/profile-record.test.mjs. tests/config-runtime.test.mjs (about 6 min) is left to hosted CI, which runs the full suite on the final head. |

Repair round 1 of at most 2 for F1/F2. After the fix: freeze S5, rerun the S4 set plus dispatch-profile and
profile-record, then resume W-reviewer for targeted closure.
