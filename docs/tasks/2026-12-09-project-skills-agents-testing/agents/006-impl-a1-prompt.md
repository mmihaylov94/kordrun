# D006 implementer A1 (W-impl-runtime, kordrun:implementer, new)

Task docs/tasks/2026-12-09-project-skills-agents-testing, branch
feat/2026-12-09-project-skills-agents-testing. Plan: agents/002-planner-result.md as amended by
agents/005-planner-revision-result.md (revision 2 wins on conflict); dispositions
decisions/002-critique-dispositions.md; user answers questions/001-qa.md.

Your slice: A1 in revision 2 section 6. Implement sections 3.1 (runtime definition checks only),
3.3 (routing module, `runtime routing`, dispatch-profile `--agent`) and 3.6 (shared frontmatter
parser).

Owned files (edit nothing else): tools/workflow/frontmatter.mjs (new), tools/workflow/routing.mjs
(new), tools/workflow/project-context.mjs (installedProfiles/frontmatter region only),
tools/workflow/dispatch-profile.mjs, tools/workflow/plugin-runtime.mjs (routing command, consumer deps,
dispatch-profile `--agent` wiring only; A2 later adds record deps and captureHook), scripts/plugin-package.mjs,
package.json (files list only, if explicit), and the existing tests your change breaks among
tests/dispatch-profile.test.mjs, tests/package.test.mjs, tests/plugin-install.test.mjs,
tests/config-runtime.test.mjs (list each edit and why).

Concurrent writers: B (config loader, schema, defaults, plugin docs/agents/skills, docs) and W-tests (new
test files, fixtures, scripts/test-shards.mjs). Do not edit their files. B is lowering the shared
test-writer default to effort medium; failures in your files caused only by that change are fixed in A2,
not now. Read `workerState().workers[id].anchor.agent` defensively (absent → null) so A1 works before
A2 lands.

Acceptance: AC4, AC5, AC18 and the A1 parts of AC1 (revision 2 section 4). Output and field shapes exactly
as revision 2 section 3.3; byte-identical dispatch-profile output without a project agent;
installedProfiles output byte-identical with the shared parser; no new git command outside the runtime
helper pattern (`detectConfig`/`requireCommitted` in project-context.mjs).

Checks: `node --test tests/dispatch-profile.test.mjs tests/package.test.mjs tests/plugin-install.test.mjs tests/config-runtime.test.mjs`
(scoped only; never `npm run check`). Do not commit.

Report: files changed, exported interfaces (names and signatures), tests edited and why, scoped results
(actual output summary), limitations and anything A2 or W-tests must know. Join condition: all owned
files consistent and scoped tests passing or a precise blocker.
