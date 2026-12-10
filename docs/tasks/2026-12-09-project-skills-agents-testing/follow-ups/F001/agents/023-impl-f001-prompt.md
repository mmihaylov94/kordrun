# D023: F001 fixes (resume of W-impl-runtime)

You are the same runtime implementer (W-impl-runtime). PR #17 is open at c437e9e. The user reported two
blockers, and the coordinator reproduced both on that head. Read these, all under
docs/tasks/2026-12-09-project-skills-agents-testing/follow-ups/F001/:

- plan.md: your assignment, items 1 to 6. Follow it exactly.
- evidence/001-reproduction.md: the reproduction output and root causes.
- evidence/001-reproduction.mjs: the reproduction script.

Summary:

- **F1.** `parseFrontmatter` reads only `^([A-Za-z][A-Za-z0-9_-]*):` keys, so a quoted-key
  (`"disable-model-invocation": true`) and a spaced-key (`disable-model-invocation : true`) manual-only skill
  read as "setting absent". They come out eligible, and the recorder accepts them.
- **F2.** `inspectAgentDefinition` never checks `description`, so a description-less specialist is selected
  and approved.

You own these files in this round:

- tools/workflow/frontmatter.mjs
- tools/workflow/routing.mjs
- tools/workflow/dispatch-profile.mjs
- tools/workflow/task-record.mjs
- tests/routing-skills.test.mjs
- tests/routing-agents.test.mjs
- tests/routing-record.test.mjs
- tests/routing-fixtures.mjs (only if a helper is needed)
- plugin/docs/WORKFLOW.md
- plugin/docs/AUDIT.md
- docs/USER_WORKFLOWS.md
- docs/workflow-config/VALIDATION_CASES.md

Touch nothing else, and do not edit the task audit.

Rules:

1. **Failing-first.** Write the regressions first. Run only the new or changed test names against the
   unfixed code, and keep the RED summary lines. Then fix, and rerun to GREEN.
2. **Keep runs scoped.** Run only the files you changed, for example
   `node --test tests/routing-skills.test.mjs`. Do not run `npm run check`; the coordinator is the single
   check runner on the frozen snapshot.
3. **Do not weaken assertions.** Ordinary skills, explicit `false` and valid specialists must behave
   exactly as before.
4. **Fail closed.** When the invocation setting cannot be determined, the skill is excluded
   (`manual-only-unparsed`) and refused by the recorder.

Return:

- Files changed, with a short reason each.
- The exact `modelInvocation` rules you implemented.
- The RED and GREEN summary lines (tests, pass, fail) for each test file you ran.
- Any deviation from plan.md, with its reason.
- Open questions.

Keep it concise.
