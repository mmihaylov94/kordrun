# D013 test writer resume (W-tests): run against A1 and B

## Changed behavior
A1 and B have joined (agents/006-impl-a1-result.md, agents/011-impl-b-default-result.md). Coordinator
decisions in decisions/004-wave1-join.md:
- Candidate diagnostics keep warnings (item 1).
- The dispatch-profile `agent` key is present only for project agents (item 2).
- A differing `--agent` now gives `replacement-required` with a generated reason, and
  `--agent kordrun:<role>` selects the built-in. A2 is implementing this now (item 3).

## Relevant files
- Yours: the files in agents/008-tests-prompt.md.
- Newly yours: `package.json` `scripts.test` only. Add your six test files.
- Read-only: A1's routing.mjs, frontmatter.mjs and dispatch-profile.mjs, and B's config-loader.mjs.
- A2 is editing task-record.mjs, audit-report.mjs, plugin-runtime.mjs, dispatch-profile.mjs and
  routing.mjs concurrently. Do not run tests that depend on A2 yet.

## Existing coverage
Your phase-1 files (agents/009-tests-result.md).

## Scoped test command
`node --test tests/routing-skills.test.mjs tests/routing-agents.test.mjs tests/config-specialists.test.mjs`

## Tasks
1. Run the scoped command.
2. Fix test-side errors:
   - AC4: assert `decision: dispatch` and no error diagnostics, or use a fixture whose maxTurns equals the cap.
   - Align your expectations with decision 004 items 2–3, including the AC16 agent-change case in
     routing-record.test.mjs (written, not run yet).
3. Report every remaining failure you believe is an implementation defect, with the evidence.
4. Add the six files to `package.json` `scripts.test`.

Never weaken an assertion just to make it pass. Report before the turn limit.
