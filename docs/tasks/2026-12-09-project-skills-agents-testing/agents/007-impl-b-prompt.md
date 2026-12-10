# D007 implementer B (W-impl-config-docs, kordrun:implementer, new)

Task docs/tasks/2026-12-09-project-skills-agents-testing, branch
feat/2026-12-09-project-skills-agents-testing. Plan: agents/002-planner-result.md as amended by
agents/005-planner-revision-result.md (revision 2 wins on conflict); dispositions
decisions/002-critique-dispositions.md; user answers questions/001-qa.md. Exact request: prompts/001.md.

Your slice: B in revision 2 section 6.

1. Config: v2 schema `agents.specialists` and `anyOf`, loader document-only rules
   (`specialists.duplicate-agent`, `specialists.kordrun-prefix`, `specialists.independence`), effective
   output without hash, present only when declared (revision 2 section 3.1). Loader git allowlist unchanged.
2. Shared default: test-writer effort medium in tools/workflow/config-defaults.v1.json and
   plugin/agents/test-writer.md (model sonnet, maxTurns 60 kept). First run the search required by
   section 6 (sourceHash, `shared:` label, `shared_defaults`, `effort.{0,6}high` near test-writer,
   historical-resume re-resolution, validate.mjs) and report it verbatim (AC19). Stop with a precise
   blocker instead of editing tests/fixtures/historical-resume/** or any immutable fixture.
3. Protocol and agent text: plugin/docs/WORKFLOW.md and plugin/docs/AUDIT.md (skill/agent selection at
   scoping via `runtime routing`; pass only selected skill path + purpose; worker reads on demand;
   resume reuses recorded selection; manual-only never selected; specialists fill an existing slot of
   the logical role, keep route limits and reviewer independence, built-in fallback; dispatch `agent` /
   `skills` and result `reported_application` fields, absent rule, recorder rules, views, report,
   minimum runtime and older-runtime failure mode; test-writer section 3.5: lightweight tests stay with
   the implementer, compact four-part test-writer handoff, Sonnet/medium default with project
   overrides, same-worker repairs, failing-first for bugs, verification reuse before any check-running
   dispatch); plugin/agents/test-writer.md, implementer.md, code-reviewer.md, docs-updater.md (read the
   listed skills on demand, report application per skill); plugin/skills/{task,bug,follow-up,test}/SKILL.md
   (one or two sentences each).
4. Docs: docs/WORKFLOW_CONFIG_CONTRACT.md (§17 or the agents section), docs/CONFIG_LOADER.md,
   docs/workflow-config/VALIDATION_CASES.md, docs/USER_WORKFLOWS.md (the user guide: how to declare
   specialists, how skills are selected, root-only discovery, "path and purpose only" not enforced,
   older-runtime failure, test-writer defaults and override; AC20), README.md, AGENTS.md, CLAUDE.md
   (keep the two consistent; state fixture-tested only, no live acceptance). Describe the shapes in
   revision 2 sections 3.3/3.4 exactly; do not claim behavior A1/A2 has not built beyond those shapes.

Owned files (edit nothing else): the files named above plus the existing tests your change breaks among
tests/config-loader.test.mjs, tests/config-contract.test.mjs, tests/config-v2.test.mjs,
tests/validator-profiles.test.mjs, tests/legacy-capture.test.mjs, tests/plugin.test.mjs,
tests/step5-fixtures.mjs, tests/kordrun-fixtures.mjs (list each edit and why). Default-caused failures in
A-owned files (dispatch-profile, profile-record, etc.) are left to A2; list the ones you observe.

Concurrent writers: A1 (frontmatter.mjs, routing.mjs, project-context.mjs, dispatch-profile.mjs,
plugin-runtime.mjs, packaging) and W-tests (new tests, fixtures, scripts/test-shards.mjs).

Checks: `node --test tests/config-loader.test.mjs tests/config-contract.test.mjs tests/config-v2.test.mjs tests/validator-profiles.test.mjs tests/legacy-capture.test.mjs tests/plugin.test.mjs`
(scoped only; never `npm run check`). Do not commit.

Report: the shared-defaults search verbatim, files changed, tests edited and why, scoped results, docs
claims that depend on A1/A2 behavior, limitations. Join condition: owned files consistent and scoped
tests passing, or a precise blocker.
