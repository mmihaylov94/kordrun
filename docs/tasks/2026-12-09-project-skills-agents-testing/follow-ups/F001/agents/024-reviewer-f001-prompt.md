# D024: F001 independent review (resume of W-reviewer)

You are the same independent reviewer (W-reviewer). Stay read-only. You closed the parent gate on 829077f9
(agents/022). The user has since reported two blockers on PR #17, and follow-up F001 fixes them.

Snapshot under review: content fingerprint 05f1a09bf50a977d69899c6a00b7a180ce2bbcd9ae90d1e3f16b96b098c97bba
(follow-ups/F001/evidence/002-content-manifest.json). Writes are frozen. It changes 11 files against the
parent's final content 901824c6:

- tools/workflow/frontmatter.mjs, routing.mjs, dispatch-profile.mjs and task-record.mjs
- tests/routing-skills.test.mjs, routing-agents.test.mjs and routing-record.test.mjs
- plugin/docs/WORKFLOW.md and plugin/docs/AUDIT.md
- docs/USER_WORKFLOWS.md and docs/workflow-config/VALIDATION_CASES.md

Read these, all under docs/tasks/2026-12-09-project-skills-agents-testing/follow-ups/F001/:

- prompt.md: the user's exact request. This is your acceptance source.
- plan.md
- evidence/001-reproduction.md: both defects reproduced before the fix, 3 of 3 failing.
- agents/023-impl-f001-result.md: the implementer's report, with RED and GREEN results, deviations and open
  questions.
- evidence/003-check-s4.md: the actual coordinator check on this snapshot. Validate and the shard check
  pass. The focused suites ran 246 tests: 233 pass, 0 fail, 13 skipped. The reproduction passes 3 of 3.

Check:

1. **F1 skills.** Do both reported variants now count as manual-only in routing and in the recorder? Is the
   setting read by YAML's rules for the forms Claude Code would accept? Is every form that cannot be
   determined excluded (fail closed)? Ordinary skills and explicit `false` must stay eligible.
   - Look for bypasses, especially lines inside block scalars, continuation lines, CRLF, BOM, tabs, comments
     and duplicate keys.
   - Check that the widened `parseFrontmatter` (quoted keys and spaces before the colon) changes nothing
     for the built-in agent profiles: project-context and installedProfiles.
2. **F2 agents.** Is a missing or blank description excluded in automatic selection, refused by
   `dispatch-profile --agent` and refused by the recorder? Does the built-in fallback hold? Does a valid
   specialist still dispatch? Name any path that still accepts a description-less specialist, for example
   resume or replacement.
3. **Regressions.** Do they meet the request: both variants, missing and blank descriptions, fallback and a
   valid specialist? Are any assertions weak?
4. **Docs.** Do they match the behaviour?
5. **Implementer's deviations and open questions.** Judge whether each is acceptable: opaque keys as
   undetermined, continuation lines, a mention in any letter case, and a skill whose description mentions
   the setting being excluded.

Return Blockers / Major / Minor with file:line, then a gate decision: closed, or open with the exact fixes.
Keep it short.
