<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
**F001 review of snapshot 4477a699…: repair needed**

The CI fix itself is correct and well tested. But the decision to count open waits of every kind, not only CI, causes a regression on a sequence that is reachable and documented: a delivered task can now be reported as `probable-stall` (exit 1) or paused forever. The user only asked for CI ("honor an open CI wait after the outcome is saved", `prompt.md:7`).

## F1 (Major): a completed task with a wait left open no longer becomes `idle`

**What changed.** `pending` is now `active.size > 0 || !outcome || declaredOpen.size > 0` (`progress.mjs:179`). Any declared wait still open, including one opened before the outcome, keeps the task pending after the outcome. Before, every such task was `idle` once the outcome was recorded.

**Why the sequence is reachable.**
- The recorder rejects only a duplicate start or an end with no matching start (`task-record.mjs:395`, `:406`). Nothing requires waits to be closed before the outcome.
- The documented usage-limit flow never records an end. `USER_WORKFLOWS.md:759` says "After the reset, run `runtime resume <task-dir>`", and `runtime resume` does not close the wait.
- The classifier treats a usage-limit pause as ending at reset plus grace (`pauseEnd`, `progress.mjs:226`). But `openAt` (`:219`) ignores that, so the wait stays open in `waitsFromRecords`, and now also in `declaredOpen`.

**Effects for a task whose usage-limit wait (with a reset time) opened during work and was never ended, followed by result and outcome:**
1. **`runtime progress` reports a stall.** The usage branch falls through once reset plus grace has passed and the outcome record lies after that boundary (`progress.mjs:244-251`). The task then goes `active`, then `quiet`, then `probable-stall` / `no-progress` 45 minutes after the last record (`:272-274`), with exit 1.
   - In the after-the-fact "reset ahead" case tested at `progress-classifier.test.mjs:155` (outcome T20, reset T90), with no end record the state becomes `probable-stall` / `no-progress-after-usage-reset` at T105 (`:249`). The test checks `pending` only up to an end record and never checks the state after the reset.
2. **The audit records it.** `--record` and the `resume` integration would append `probable-stall` to a delivered task's audit.
3. **Retroactive gaps.** `pending_at(outcome time)` is now true, so when a later record arrives (for example a follow-up start days later), `detectGaps` (`:382`, `:398`) flags the whole delivered period as a probable-stall gap, and `planProgressRecords` appends it. Before the fix, `pending_at` was false there and the silence was skipped.

**Other kinds of forgotten wait:**
- A usage-limit wait with no reset time: `usage-limit-pause` forever (`:246`), with the advice "Continue after the usage limit resets".
- A forgotten command, device or declared agent wait: `long-running`, then `probable-stall` / `wait-exceeded` (`:266`).
- A forgotten user wait: `waiting-user` forever. This is harmless but surprising.

**Missing test.** No test covers a wait opened before the outcome and left open across it. The classifier test of all kinds open after the outcome (ci, command, device, user) checks only `pending`, not the state these waits lead to.

**Repair options (the coordinator decides; C1 needs amending):**
- **(a)** Keep pending only for waits opened after the current scope's outcome. This is what F001-1 needs, and it could also be limited to `ci` and `user`.
- **(b)** Do not count a usage-limit wait with a reset time once reset plus grace has passed. This makes pending depend on time, not only on record times, so C1 changes. Also decide what happens to forgotten command, device and agent waits.
- **(c)** Either way, add regressions:
  - a usage-limit wait with a reset, opened before the outcome and never ended, gives `idle` (or the decided state) at outcome plus 60 minutes, through the CLI as well;
  - a later follow-up start creates no retroactive gap.

A documentation-only route (require an end record for every wait, including after a usage-limit reset) is weaker. The classifier itself treats the reset as ending the pause, and existing audits may already hold open usage-limit waits. I did not survey existing audits.

## N1 (Nit, no action)
On a duplicate start, `waitsFromRecords` overwrites its map entry while `declaredOpen` uses a set, so the two can disagree. This cannot happen, because the recorder rejects duplicate starts (`task-record.mjs:395`).

## Confirmed correct
- **Consistency with `waitsFromRecords`.** The key (kind plus ref) is the same. A usage-limit wait declared after the fact whose reset had already passed never stays open, matching `task-record.mjs:401`. An end with no open wait is ignored, and the recorder rejects it anyway.
- **`pending_at`.** It follows record times, as C1 requires. In the F001 sequence `pending_at(T20)` is false, so no gap is reported between the outcome and the CI start, and the CI interval never classifies as `probable-stall`.
- **Completed task with no declared wait.** `declaredOpen` is empty, so the expression is the same as before and the task is `idle`. The existing tests at `progress-classifier.test.mjs:76-90` and the "AC12 idle" test are unchanged.
- **Tests cover the exact sequence.** Dispatch, result and outcome go through the real recorder. Then:
  - CI start at T30;
  - T31: `waiting-ci` / `ci-pending`, `open_wait` ci / abc1234;
  - T63: `long-running` / `ci-long-running`;
  - end at T70, then T75: `idle` with `open_wait` null;
  - `--now` at earlier times keeps its earlier answers.
- **`--record` cases.** The real-clock case (a) is deterministic: the wait opens seconds before `--record`, well inside the 30-minute CI threshold, and gap detection is skipped. It records idle, waiting-ci, nothing on an unchanged run, then idle. The past-start case (b) goes `long-running` to `idle` and checks the line in `status.md`.
- **No weakened assertions** in the test regions I read.
- **Outcome-before-publication and recorder rules are unchanged.** `task-record.mjs` is not in the changed set, and lines 388-409 are as before. The evidence states the production change is limited to `taskProgressContext`, its doc comment and the `no-pending-work` text. The new text (`progress.mjs:280`) is accurate.

## Checks
I confirmed the numbers from `follow-ups/F001/evidence/002-checks-f1.md` and `follow-ups/F001/agents/034-tests-focused-run-result.md`:

| Run | Result |
| --- | --- |
| Reproduction on 5fe4fb1 (unchanged code) | exit 1, 6 of 6 F001-1 tests fail |
| Progress suites | 40/40 pass |
| Config and verification suites | 67/67 pass |
| Dayflow shape, route and device-scope suites | 116/116 pass |
| Plugin suites | 83 pass, 7 platform skips |
| F001-1 rerun | 6/6 pass |

The snapshot fingerprint was unchanged before and after the runs. The full `npm run check` was not run locally, and the hosted checks on the final PR head are still pending.

## Limits of this review
I had no shell, so I neither ran checks nor viewed `git diff`. My review is a reading of the current files. I did not compare the rest of `progress.mjs` line by line against 5fe4fb1.

## Relevant files
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\progress.mjs (lines 147-189, 219, 226, 237-275, 369-405)
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\task-record.mjs (lines 388-409)
- c:\Users\mmiha\Programming\kordrun-verification\tests\progress-classifier.test.mjs (lines 92-179, 149-158)
- c:\Users\mmiha\Programming\kordrun-verification\tests\progress-runtime.test.mjs (lines 256-359)
- c:\Users\mmiha\Programming\kordrun-verification\docs\USER_WORKFLOWS.md (lines 753, 759)
- c:\Users\mmiha\Programming\kordrun-verification\docs\tasks\2026-12-08-verification-reuse-stall-detection\follow-ups\F001\evidence\002-checks-f1.md
