# D020 test writer repair round 1 (W-tests, resume)

## Changed behavior
These are the review dispositions in decisions/006-review-dispositions.md, with the findings in
agents/018-reviewer-result.md. A is changing the runtime at the same time (m1, m2, m3, m4, m8). Two
results apply to you:
- Skill names are restricted to the ID pattern, and git now receives literal pathspecs.
- An anchored specialist that is no longer declared gives `blocked` with `agent.not-declared`.

The npm run check on f09a835a failed 2 tests (evidence/002-check-s1.md). Both are in
tools/workflow/workflow.test.mjs (:271 and :536), with `.claude/agents/dayflow-test-writer.md:
model/effort profile invalid`. The cause: those tests validate the Dayflow templates against the
default shared profiles. Since decision 003, the templates are validated against `templateProfiles`.

## Relevant files
Yours:
- your existing files
- tests/config-v2.test.mjs (taken over from B)
- tools/workflow/workflow.test.mjs (only the two failing tests)
- scripts/test-shards.mjs

Read-only for you: all implementation files.

## Existing coverage
- Your six files, as reported in agents/015-tests-replay-cost-result.md.
- tests/validator-profiles.test.mjs: B's VP tests, which already show the `templateProfiles` pattern.

## Scoped test command
`node --test tests/routing-skills.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/routing-replay.test.mjs tests/config-v2.test.mjs tools/workflow/workflow.test.mjs`

## Tasks
1. **M1.** Extend the replay header so it states:
   - the after side forces the lightweight route on every scope, while PR #16's main scope used the full route;
   - check runs become `verify run`, which comes from PR #15;
   - the before executions are a re-enactment that the fixture determines.
2. **m5.** Narrow the `asBeforeDefaultsChange` mapping, and assert that Dayflow's effective test-writer effort is high.
3. **m6.** Match specific refusal message fragments instead of broad alternations.
4. **m7.** Compare the source hashes against the PR #16 records whenever that directory exists.
5. **m2 / m3 tests.**
   - m2: a glob-like skill directory name is excluded or refused.
   - m3: an undeclared anchored specialist is blocked with `agent.not-declared`.
6. **workflow.test.mjs :271 and :536.** Pass the template profiles the same way the VP tests do. Do not
   weaken what these tests assert.
7. **m10.** Measure routing-skills, routing-agents, routing-record and test-writer-routing alone. Set the
   measured weights and drop the 'estimated' marker for each file you measured.

Run the A-dependent tests (m2, m3, m6 where the messages changed) only after A reports. The coordinator
will tell you. Report the actual results and the new replay header verbatim. Never weaken an assertion.
Report before you reach the turn limit.
