# Routing replay output (from check run S2, snapshot 829077f9)

Source: tests/routing-replay.test.mjs (AC11), run inside `npm run check` S2 (evidence/004-check-s2.md);
fixture tests/fixtures/routing-replay/ captured read-only from the PR #16 task records (hash-checked
against them by the consistency test). Structural what-if, not a benchmark: counts only, no timings, no
tokens. The header lines are part of the test output and state what the counts can and cannot show.

```
Routing replay: structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)
Reading the counts:
  - the after side forces the lightweight route on every scope; PR #16's main scope used the full route
  - check runs become `verify run`, which comes from PR #15
  - the before command executions are a re-enactment that the fixture determines, not executions PR #16 measured
  - so the differences come from the combined rules of PR #15, PR #16 and this task, not from this task alone;
    this task's own part: the lightweight route refuses a test writer, no test-writer or check-runner dispatch is needed, and a resume reuses agent and skills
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

Test results in the same run (verbatim; other suites' lines that the parallel runner interleaved are
omitted). The replay took 187.7 s here under the full parallel check load; it was bounded at 58.6 s
when run alone.

```
✔ AC11 the committed work items are consistent with their source identity and the check-runner classification (68.6928ms)
✔ AC11 replay of the PR #16 work items: structural what-if, before and after, by counts (187704.5564ms)
```
