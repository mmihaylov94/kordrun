All six files pass against the real tree. The final state was confirmed in pieces, not in one clean run of all six after the last edits. `npm run check` was not run.

## Results
- **Full scoped run, before the last fixes:** 62 tests; 58 passed, 4 failed (AC10 wording, AC16, AC17, replay). All of `routing-skills`, `config-specialists` and `routing-agents` passed, including the reworked AC4 and AC5.
- **Re-run of `routing-record` and `test-writer-routing`:** 24 tests; 23 passed. The one failure was AC17, which passed on its own after one more fix. AC16 and AC10 passed in this run.
- **Replay alone, final version:** 2 of 2 passed. The check test took 514 s.
- **Implementation defects found:** none. Every failure was a test-side error.

## Test-side fixes
- **Decision 005 item 1:** removed `kordrun:implementer` from the stale usage-error list in `routing-agents.test.mjs`, and added an assertion that `--agent kordrun:<role>` selects the built-in agent for a new worker.
- **Item 2:** the `no-maxturns` swap now expects `blocked` with `max_turns.unverifiable`. I added an `android-alt` implementer specialist that can be used, so the replacement case stays covered.
- **Item 3:** the hook capture in `routing-record.test.mjs` now finds its event by `agent_id`. The ID needed characters without colons, and the lookup no longer depends on a prior event count.
- **Item 4:** the WORKFLOW.md check in `test-writer-routing.test.mjs` now matches across whitespace (`scoped\s+test\s+command` and the same for the other three parts).
- **AC16:** a new test in `routing-record.test.mjs` covers swapping an anchored worker to `android-alt`:
  - any reason other than the generated one is refused, and the generated one is accepted;
  - the new agent becomes the anchor, while skills stay inherited from D001;
  - a replacement that omits both `agent` and `skills` inherits them;
  - inherited skills must still name their path in the prompt, which the recorder enforces.
- **`routing-replay.test.mjs`:**
  - for a refused item, the fallback worker is now the scope's own implementer identity;
  - the lightweight limit of one implementer identity applies per scope, so one scope may use a different identity than an earlier scope; the test therefore asserts one implementer identity per scope instead of one overall.
- **Regex repair:** a shell edit stripped the backslashes from the AC10 regexes; I restored them with the Edit tool.

## Replay table (verbatim, final run)
```
Routing replay: structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)
source: 2026-12-09-lightweight-default-batched-bookkeeping, 53 dispatches ({"task":36,"F001":11,"F002":6})
{
  "before": {
    "worker_dispatches": 53,
    "per_role": {
      "kordrun:code-reviewer": 11,
      "kordrun:docs-updater": 1,
      "kordrun:implementer": 19,
      "kordrun:plan-critic": 2,
      "kordrun:planner": 3,
      "kordrun:test-writer": 17
    },
    "distinct_identities": {
      "kordrun:code-reviewer": 1,
      "kordrun:docs-updater": 1,
      "kordrun:implementer": 2,
      "kordrun:plan-critic": 1,
      "kordrun:planner": 1,
      "kordrun:test-writer": 1
    },
    "test_writer_dispatches": 17,
    "check_running_dispatches": 7,
    "verify_invocations": 0,
    "command_executions": 14,
    "repeated_executions": 2,
    "already_verified": 0,
    "recorder_refusals": 0,
    "refused_by": {},
    "max_implementer_identities_in_one_scope": 2,
    "record_calls": 109,
    "mode_differences": []
  },
  "after": {
    "worker_dispatches": 40,
    "per_role": {
      "kordrun:code-reviewer": 11,
      "kordrun:implementer": 29
    },
    "distinct_identities": {
      "kordrun:code-reviewer": 1,
      "kordrun:implementer": 2
    },
    "test_writer_dispatches": 0,
    "check_running_dispatches": 0,
    "verify_invocations": 7,
    "command_executions": 12,
    "repeated_executions": 0,
    "already_verified": 1,
    "recorder_refusals": 27,
    "refused_by": {
      "planner": 3,
      "plan-critic": 2,
      "resume that changes skills": 1,
      "second implementer identity": 10,
      "test-writer": 10,
      "docs-updater": 1
    },
    "max_implementer_identities_in_one_scope": 1,
    "record_calls": 113,
    "mode_differences": []
  }
}
```

**Reading the table:**
- **Dispatches:** the after run drops the test-writer, planner, plan-critic and docs-updater dispatches. Refused test-writer work moves to the implementer, so implementer dispatches rise from 19 to 29.
- **Commands:** the after run executes 12 commands against 14 before. The repeated check on an unchanged snapshot is reported as `already-verified` and executes nothing.
- **Refusals:** the 27 refusals are the new lightweight-route and skill rules rejecting items the old pattern allowed.
- **Identities:** the after run has two implementer identities in total, one per scope.
- **Modes:** for every item, the runtime's new/resume decision matched the recorded mode.

## Not done
- The agent-change case stays out of the replay; AC16 covers it in `routing-record.test.mjs`.
- The docs correction queued in decision 005 is still open: `plugin/docs/WORKFLOW.md` still mentions `usage.agent-anchor`. My tests only assert that this code never appears in output.

## Files changed
All paths are under `c:\Users\mmiha\Programming\kordrun\`:
- `tests\routing-agents.test.mjs`
- `tests\routing-record.test.mjs`
- `tests\test-writer-routing.test.mjs`
- `tests\routing-replay.test.mjs`
- `package.json`
