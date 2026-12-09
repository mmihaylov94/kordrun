<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
F001 run on snapshot `a09a98d2…0f69eb`: 4 of the 5 requested runs pass. Run 1 fails with one test, and run 5, the second F001 run, fails with the same test. I edited nothing and did not retry anything. The fingerprint matched the manifest `follow-ups/F001/evidence/003-content-manifest-f2.json` before and after the runs. Both compares gave exit 0, `unchanged: true`, and no added, removed or changed files.

Fingerprint command: `node tools/workflow/plugin-runtime.mjs fingerprint --compare docs/tasks/2026-12-08-verification-reuse-stall-detection/follow-ups/F001/evidence/003-content-manifest-f2.json`.

| # | Command | Exit | Tests | Pass | Fail | Skipped | Wall time |
|---|---|---|---|---|---|---|---|
| 1 | `node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs` | 1 | 46 | 45 | 1 | 0 | 54 s |
| 2 | `node --test tests/config-v2.test.mjs tests/verification.test.mjs` | 0 | 67 | 67 | 0 | 0 | 52 s |
| 3 | `node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs` | 0 | 116 | 116 | 0 | 0 | 110 s |
| 4 | `node --test tests/plugin.test.mjs tests/plugin-install.test.mjs` | 0 | 90 | 83 | 0 | 7 | 52 s |
| 5 | `node --test --test-name-pattern=F001-1 tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs` | 1 | 12 | 11 | 1 | 0 | 23 s |

No docs test checks `docs/USER_WORKFLOWS.md` for content. The only test file that references it is `tests/plugin-install.test.mjs`, which matches error messages that point to it. That file ran in run 4 and passed. Logs are in `.kordrun/scratch/f2-1.log` through `f2-5.log`.

**Failing test (runs 1 and 5, identical):** `F001-1 reviewer regression (b) through the CLI: a CI wait opened after the task outcome and never ended, then a follow-up start and its outcome: idle afterwards`, at `tests/progress-runtime.test.mjs:428`. The failure is at line 446, the last section of the test:

```
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  + actual - expected
    [
  +   'long-running',
  +   'ci-long-running'
  -   'waiting-ci',
  -   'ci-pending'
    ]
      at TestContext.<anonymous> (file:///C:/Users/mmiha/Programming/kordrun-verification/tests/progress-runtime.test.mjs:446:10)
```

What passed before that line in the test:
- The earlier CI wait gives `waiting-ci` at 60 and `long-running` at 90 and 95.
- After the follow-up outcome, the state is idle at 155 minutes and 24 hours, with `open_wait` null.

What fails: after the follow-up's outcome I open a new CI wait, `def5678`, at T200. At T201 the CLI reports `long-running` / `ci-long-running` instead of `waiting-ci` / `ci-pending`.

**Likely cause (from reading `tools/workflow/progress.mjs`, not confirmed by a run):**
- In `classifyAt`, `const ci = open.filter(wait => wait.kind === 'ci')[0]` takes the first open CI wait.
- `waitsFromRecords` is not scoped to the current follow-up, so the forgotten `abc1234` wait from the first scope is still in the list.
- Once the new CI wait makes the task pending again, the classifier picks the stale wait, which is about 171 minutes old, and reports `long-running`.
- The `pending` computation clears the forgotten wait, but the state selection still sees it.
- This probably affects `open_wait` and the measures the same way.

The classifier test file has a matching case: "a new CI wait after the follow-up outcome counts again and ends normally". It passed, but I believe it only asserts `pending` and `pending_at`, not the classified state.

The `would_record <= 1` assertion in regression (a) passed. The other new C1a tests passed too. They are the command/device/usage-limit/user test, regression (a) through the CLI, and all the classifier-level C1a tests.

This is a possible defect in W-impl-a's C1a change, or a gap in the decision text, rather than a test mistake. Whether to scope the open waits to the current scope, or to pick the newest CI wait instead of the first, is your call. I did not change the assertion.
