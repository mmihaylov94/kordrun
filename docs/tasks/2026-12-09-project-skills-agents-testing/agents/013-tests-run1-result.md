The first run found one test-side error (AC4) and an outdated expectation (AC5). I fixed both, but I can't confirm the fixes yet: A2's in-progress edit currently breaks every runtime start, so no test that uses the routing harness can run.

**Current blocker:** line 10 of `tools/workflow/task-record.mjs` imports `agentChangeReason` from `dispatch-profile.mjs`, and that export doesn't exist yet. A2 is mid-edit, and I left those files alone. The same break also fails the AC7 "writer+reviewer specialist" test. That test is correct and should pass once A2's tree is consistent.

**First run:** `node --test tests/routing-skills.test.mjs tests/routing-agents.test.mjs tests/config-specialists.test.mjs`
- 36 tests: 28 pass, 8 fail.
- `config-specialists`: all 7 pass.
- The AC18 parser tests pass, as do most of AC1, AC4, AC5 and AC7 in `routing-agents`.

**Test-side fixes in `tests/routing-agents.test.mjs`:**
- **AC4.** The test expected empty candidate diagnostics, but the runtime correctly returns the warning `max_turns.installed-lower` (installed 60, configured 80). The test now asserts `decision: dispatch`, no error-severity diagnostics, and that any warning is `max_turns.installed-lower`. This follows decision 004 item 1.
- **AC5 and the agent-change case.** I rewrote both anchor tests to decision 004 item 3:
  - `--agent` that differs from the anchor gives `replacement-required`, with a reason naming the old and the new agent, and with fresh parameters and evidence for the new agent.
  - `--agent kordrun:implementer` replaces a specialist with the built-in agent.
  - `usage.agent` still covers an agent that is undeclared, or declared for another role.
  - `usage.agent-anchor` must not appear.

  These tests need A2's dispatch-profile change.
- **AC16.** The agent-changing replacement case in `routing-record.test.mjs` is not updated yet. It depends on A2's recorder, so I'm leaving it until A2 joins.

**`package.json`:** the six new test files are now in `scripts.test`, and the JSON still parses.

**Remaining failures, all waiting on A2.** None of them shows an implementation defect yet.
- AC2: three `routing-skills` tests get the recorder's "Invalid audit record fields", because it doesn't accept `agent` or `skills` yet.
- AC5 (two tests) and AC7 (the recorder-refusal test): the same recorder rejection, or the dispatch-profile change from decision 004 item 3.

Not run yet: `routing-record`, `test-writer-routing`, `routing-replay`, and `npm run check`. When A2 joins, tell me and I'll rerun all six files and check the replay run against the real tree.

Files edited, both under `c:\Users\mmiha\Programming\kordrun\`:
- `tests\routing-agents.test.mjs`
- `package.json`
