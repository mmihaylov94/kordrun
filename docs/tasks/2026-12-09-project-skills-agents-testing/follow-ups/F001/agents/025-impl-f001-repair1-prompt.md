# D025: F001 repair round 1 (resume of W-impl-runtime)

The independent review of your D023 changes left the gate open with no blockers. Read these, under
docs/tasks/2026-12-09-project-skills-agents-testing/follow-ups/F001/:

- agents/024-reviewer-f001-result.md: the findings, with file:line.
- decisions/001-review-dispositions.md: what to do. Follow it exactly.

What to fix:

- **M1.** Add one helper that decides whether a raw description is missing, and use it in both
  `inspectAgentDefinition` and `inspectSkill`. A raw description counts as missing when it is any of:
  - empty;
  - `~`;
  - `null`, `Null` or `NULL`;
  - text that starts with `#`;
  - text that starts with `[`, `{`, `!`, `&` or `*` (fail closed).

  Quoted values keep the current unquote-and-trim rule. Add regressions for `description: ~`,
  `description: null` and `description: # TODO`, plus one flow or tag form: an agent whose description is
  one of these is excluded and blocked, and a skill is excluded.
- **M2.** Add `<<`, `'<<'` and `"<<"` at the start of a line to OPAQUE_KEY. Add both reviewer forms to the
  `undetermined` cases:
  - `<<: {"disable-model-invocation": true}`
  - an anchored mapping followed by `<<: *d`
- **m1.** Fix the WORKFLOW.md wording: "a double-quoted key with an escape at the start of a line". Also
  name the merge key there.
- **m2.** Document, in WORKFLOW.md and USER_WORKFLOWS.md, that the description must be on the key line or in
  a `>`/`|` block, and that otherwise the agent or skill is excluded as `description-missing`. Do not change
  the parser for this.

You own the same files as in D023. Do not edit the task audit.

How to work:

1. Write the new regressions first and capture RED with `--test-name-pattern`.
2. Then fix and capture GREEN for each file you changed.
3. Also run `node --test tests/dispatch-profile.test.mjs tests/profile-record.test.mjs` once after the fix
   and report its summary. Do not run `npm run check`.

Return:

- files changed;
- RED and GREEN summary lines;
- any deviation from the dispositions;
- open questions.

Keep it concise.
