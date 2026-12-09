The replay check now takes 58.6 s when run alone, down from 514 s. In one clean run of all six files, everything passed (62/62) in 342.9 s, and the replay took 127.8 s inside it. That figure is the replay under load from the other five files, and it is probably the better guide to CI. The 58.6 s is a single solo measurement. `npm run check` was not run.

## What changed in `tests/routing-replay.test.mjs`

**Before (old pattern)**
- Counts come straight from the committed fixture; nothing is re-recorded.
- The old pattern's command executions still run for real, in a scratch directory. That is 7 check-running dispatches times 2 commands, so 14 executions, including 2 repeats on an unchanged snapshot.
- Record calls are derived as one per event: 110.

**After (new pattern)**
- Still runs through the real runtime CLI and recorder, on a temporary configured repository.
- Accepted events are batched:
  - a result travels with the next dispatch;
  - scope changes carry the follow-up record and the route record.
- Unchanged routing and dispatch-profile answers are fetched once per scope. This is safe because the recorder recomputes and checks the evidence for every event anyway.
- All 7 `verify run` calls are real, including the `already-verified` repeat that executes no command.

**In-process vs. runtime CLI.** I ran the recorder library in process in two places, where a runtime CLI call would cost about a second each. You asked for "in-process only where the runtime path isn't under test", so please check whether you read the boundary the same way.
- The 26 route refusals run in process. Each asserts the route message and that the audit is untouched.
- Resume and result batches run in process.
- Six batches that start a worker, follow-up or route, plus the skills-changing resume, still go through the runtime CLI because they need the repository checks.

**Assertions.**
- Every earlier assertion is kept.
- Added: the batched record calls must be fewer than the 110 one-per-event calls.
- Dropped: the old before-side replay checks (recorded-mode match and accepted dispatch), since that history is no longer re-recorded.

## Timing

- Replay alone: 58.6 s. `scripts/test-shards.mjs` now uses this measured weight, with the 'estimated' marker removed.
- The other five files keep their 'estimated' marker, because I did not measure any of them alone.

## Six-file clean run

62 tests: 62 pass, 0 fail. The per-file durations are sums of test durations while all six files ran in parallel, so they are inflated by load.

| File | Tests | Sum of test durations (s) |
| --- | --- | --- |
| routing-skills | 14 | 146.0 |
| config-specialists | 7 | 0.7 |
| routing-agents | 15 | 262.1 |
| routing-record | 17 | 339.5 (one title did not match while summing, so this is low) |
| test-writer-routing | 6 | 117.0 |
| routing-replay | 2 | 127.8 (the check test; the consistency test took 3 ms) |

The 'estimated' weights for the other four files (40, 60, 90 and 30 s) are probably too low: the figures under contention are several times larger. They need solo measurements before shard balancing can rely on them.

## Replay table (verbatim, last solo run; the six-file run printed the same counts)

```
Routing replay: structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)
source: 2026-12-09-lightweight-default-batched-bookkeeping, 53 dispatches ({"task":36,"F001":11,"F002":6})
{
  "before": {
    "basis": "derived from the committed fixture; command executions run for real in a scratch directory; record calls derived (one per event, nothing batched)",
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
    "record_calls": 110
  },
  "after": {
    "basis": "real runtime CLI and recorder on a temporary configured repository; accepted events batched; refusals and resume/result batches run the same recorder library in process",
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
    "record_calls": 47,
    "record_calls_via_runtime_cli": 6,
    "recorded_events": 86
  }
}
```

The 27 "after" refusals are the 26 route refusals plus the skills-changing resume. The 110 one-per-event calls and the 47 batched calls are not comparable as a time saving, because 41 of the 47 batches ran in process.

## Files changed

All paths are under `c:\Users\mmiha\Programming\kordrun\`:
- `tests\routing-replay.test.mjs`
- `scripts\test-shards.mjs`
