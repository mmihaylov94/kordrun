# D008 test writer (W-tests, kordrun:test-writer, new)

Task docs/tasks/2026-12-09-project-skills-agents-testing. Plan: agents/002-planner-result.md amended by
agents/005-planner-revision-result.md (revision 2 wins). Acceptance criteria: revision 2 section 4 plus
unchanged ones in the original section 4.

## Changed behavior

- Skill eligibility and `runtime routing` output (revision 2 §3.3); shared frontmatter parser (§3.6).
- v2 `agents.specialists` loader rules (§3.1); specialist ranking, fallback reasons, dispatch-profile
  `--agent` (§3.3).
- Dispatch `agent`/`skills`, result `reported_application`, absent/inherit rule, recorder rules, views,
  report, captureHook mapping (§3.4).
- Test-writer default Sonnet/medium with project override; lightweight feature refuses a test writer;
  same-worker repair resumes (§3.5, AC10).
- Bounded replay (§8).

## Relevant files

Being written now by others (read-only for you): tools/workflow/frontmatter.mjs, routing.mjs,
dispatch-profile.mjs, plugin-runtime.mjs, project-context.mjs (A1); task-record.mjs, audit-report.mjs
(A2, after A1); config-loader.mjs, v2 schema, config-defaults.v1.json, plugin docs (B).
You own only: tests/routing-fixtures.mjs, tests/fixtures/capture-routing-replay.mjs,
tests/fixtures/routing-replay/{work-items.json,source.json}, tests/routing-skills.test.mjs,
tests/config-specialists.test.mjs, tests/routing-agents.test.mjs, tests/routing-record.test.mjs,
tests/test-writer-routing.test.mjs, tests/routing-replay.test.mjs, scripts/test-shards.mjs (add the six
files with estimated timings marked 'estimated'). Never commit `.claude/` into the repository; build
skill/agent fixtures in temporary git repositories. Replay source (read-only, via readTaskRecords):
docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping.

## Existing coverage

Patterns to reuse rather than reinvent: tests/bookkeeping-replay.test.mjs (counter harness, temp repo,
real runtime), tests/route-record.test.mjs and tests/batch-record.test.mjs (route/batch recording),
tests/profile-record.test.mjs and tests/dispatch-profile.test.mjs (profile evidence, resume,
replacement), tests/config-v2.test.mjs and tests/config-fixtures.mjs (v2 configs), tests/kordrun-fixtures.mjs,
tests/step5-fixtures.mjs. Read only what you reuse.

## Scoped test command

`node --test tests/routing-skills.test.mjs tests/config-specialists.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs tests/routing-replay.test.mjs`

Phase 1 now: write fixtures, run the replay capture once, and write the tests against the settled
shapes. Run a test file only after its implementation slice has joined (the coordinator tells you); do
not edit implementation files; never weaken an assertion to pass; never run `npm run check`. Report:
files written, which ACs each test covers, the replay fixture's actual dispatch count and per-role
counts, anything in the shapes that was ambiguous, and test results if any were run. If you approach
your turn limit, stop and report what is done and what remains.
