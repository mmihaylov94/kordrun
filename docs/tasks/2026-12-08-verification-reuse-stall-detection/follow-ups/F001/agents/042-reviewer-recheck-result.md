<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
**F001 re-review of snapshot bedcaa70…: close**

The F1 and F2 repairs are correct, the scenarios I raised now stay `idle`, and the user's CI sequence holds. I found one new Minor issue, which only needs disclosure, and one Nit. Neither blocks the gate.

## F1 and F2 dispositions: confirmed
- **F1 (decision F001-C1a).** `taskProgressContext` (`progress.mjs:155-187`) now counts only a `ci` or `user` wait whose start record comes after the current scope's outcome (`:173`). A follow-up start or the scope's outcome clears that set (`:166-167`). Waits of other kinds, and waits opened before the outcome, no longer keep a completed scope pending.
- **F2 (decision F001-C1b).** The CI branch now picks the most recently started open CI wait (`:251`), the same way user and usage-limit waits are picked (`:240`, `:242`).
- **Docs.** The `idle` row (`docs/USER_WORKFLOWS.md:753`), the sentence at `:762` and the `no-pending-work` text (`progress.mjs:279`) match the new rule.

## My earlier F1 scenarios now stay idle
- **Usage-limit wait left open across the outcome.** `pending` is false after the outcome, so `classifyAt` returns `idle` (`:238`). Covered by regression (a): the classifier test at `progress-classifier.test.mjs:188-209` checks outcome plus 60 minutes and a day later, and the CLI test at `progress-runtime.test.mjs:397-426` checks `open_wait` null and no recovery action.
- **Retroactive gaps after a later follow-up start.** `pending_at(outcome)` is false, so `detectGaps` skips the delivered period (`:382` in the earlier read). Covered by `planProgressRecords` and `detectGaps` assertions (`:196-208`) and by the CLI check `would_record <= 1` (`:423`).
- **Forgotten command or device waits.** Opened before the outcome they are not pending (classifier test `:159-167`). Opened after it they are not pending either (classifier test `:134-138`; CLI test `:374-383` stays `idle` at 40, 120 and 1440 minutes).

## The user's exact sequence holds
The CLI test (`progress-runtime.test.mjs:278-317`) runs a real recorded dispatch, result and outcome, then a CI wait:
- at 1 minute: `waiting-ci` / `ci-pending`, `open_wait` ci / abc1234;
- at 33 minutes: `long-running` / `ci-long-running`, exit 0;
- after the end record: `idle` with `open_wait` null, while earlier times keep their earlier answers.

The `--record` transitions (`:319-359`) are unchanged and still deterministic. F2 is covered at `:445-448`: a new CI wait after a follow-up's outcome reads `waiting-ci` at T201. The stale wait would have given `long-running` there, so this proves the newer wait is chosen.

## New findings

**N2 (Minor, disclose): a stale wait opened before the outcome still decides the state during a CI wait opened after it.**
- **Cause.** Whether the task is pending is now judged by scope, but `classifyAt` still looks at every open wait. `waitsFromRecords` is unscoped, and the classifier checks user waits before usage-limit and CI waits (`:239-251`).
- **Effect.** Take a user wait opened during work and never ended, then the outcome, then a CI wait. During the CI wait the state is `waiting-user` / `user-input-pending` and `open_wait` is the old user wait. `waiting-ci` and `long-running` are never shown. A usage-limit wait without a reset left open the same way gives `usage-limit-pause` during the CI wait.
- **Rare stall case.** Suppose a usage-limit wait whose reset is still ahead is left open while work continues, and the outcome and CI start records are written before reset plus grace. The state turns `probable-stall` / `no-progress-after-usage-reset` (exit 1) at that boundary (`:247`), and a later record would add a retroactive gap.
- **Why Minor.** It needs a wait that was never ended, against the guide (`:757-758`). The realistic case exits 0 and never stalls. It is the same stale-wait class as the limitation already in `review-dispositions-r2.md`. Before F001 these cases read `idle`, which was also wrong, so it is not a regression against 5fe4fb1. No test covers it.
- **Recommendation.** Add it to the known limitation in `review-dispositions-r2.md`. Optionally add a clause to `USER_WORKFLOWS.md:762` saying a user or usage-limit wait that is still open takes precedence. A code fix would need waits scoped by scope, which C1b deliberately did not take.

**N3 (Nit).** The F2 regression does not assert `open_wait.ref === 'def5678'` at T201 (`progress-runtime.test.mjs:446`), and there is no classifier-level test of two open CI waits. The state assertion already proves which wait was chosen, so no action is needed.

## Other checks
- **No new regression from C1b before the outcome.** With two CI waits open in one scope, the newer one now decides, which reads `waiting-ci` for longer. That matches how user and usage-limit waits are handled. The open-wait set that `--record` compares covers all open waits, so it is unaffected. The existing AC12 CI and precedence tests pass.
- **Existing tests.** The F001 assertions that changed (for example, a usage-limit wait declared after the fact no longer counts as pending) follow the C1a decision; they are not weakened. The AC12 tests I read (`progress-classifier.test.mjs:254-298`) are unchanged in substance.
- **Recorder and outcome-before-publication.** The recorder rules are unchanged: it rejects duplicate starts and ends with no matching start (`task-record.mjs:395`, `:406`). The test task still writes `outcomes/001.md` before the CI wait.
- **Known limitation.** An unended CI wait keeps counting in `measures.wait_ms`. This is disclosed in `review-dispositions-r2.md` and I did not re-raise it.

## Check results
I confirmed these from `follow-ups/F001/evidence/005-checks-f3.md` and its source, agent result 041. The fingerprint was unchanged before and after the runs.

| Run | Result |
| --- | --- |
| Progress suites | 46/46 pass |
| Config and verification suites | 67/67 pass |
| Dayflow shape, route and device-scope suites | 116/116 pass |
| Plugin suites | 83 pass, 7 platform skips |
| F001-1 rerun | 12/12 pass |
| Previous snapshot a09a98d2… | 45/46, failing at `:446`; this is the failure F2 fixed |

The full `npm run check` was not run locally, and the hosted Linux and Windows checks on the final PR head still decide the PR. I had no shell, so I ran nothing myself and did not view `git diff`. My review is a reading of the current files.

## Gate decision: close
F1 and F2 are resolved and verified by the recorded focused runs. N2 needs only a disclosure, not a repair round. N3 needs no action.

## Relevant files
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\progress.mjs (lines 155-187, 235-274, 279)
- c:\Users\mmiha\Programming\kordrun-verification\tests\progress-classifier.test.mjs (lines 92-249)
- c:\Users\mmiha\Programming\kordrun-verification\tests\progress-runtime.test.mjs (lines 256-449)
- c:\Users\mmiha\Programming\kordrun-verification\docs\USER_WORKFLOWS.md (lines 751-762)
- c:\Users\mmiha\Programming\kordrun-verification\docs\tasks\2026-12-08-verification-reuse-stall-detection\follow-ups\F001\review-dispositions-r1.md
- c:\Users\mmiha\Programming\kordrun-verification\docs\tasks\2026-12-08-verification-reuse-stall-detection\follow-ups\F001\review-dispositions-r2.md
- c:\Users\mmiha\Programming\kordrun-verification\docs\tasks\2026-12-08-verification-reuse-stall-detection\follow-ups\F001\evidence\005-checks-f3.md
