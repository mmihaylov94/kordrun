<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
Both test files are updated to F001-C1a, and both pass `node --check`. I have run no tests since the edits, as instructed. I am waiting for your go-ahead once W-impl-a has finished.

**`tests/progress-classifier.test.mjs`**

| Lines | Test | Status |
|---|---|---|
| 99 | `F001-1 taskProgressContext: a CI wait opened after the final outcome is pending while it is open …` | Unchanged. This is the exact CI sequence: wait T30–T70, with pending at 30, 31, 63 and 69.9, and not pending at 25, 70 and 80. |
| 127 | `… (C1a): a ci or user wait opened after the outcome is pending; a command, device or usage-limit wait opened after it is not; waits are keyed by kind and ref` | Replaces the "any declared wait kind" test. |
| 159 | `… (C1a): a wait opened before the outcome and left open does not keep the completed scope pending, whatever its kind` | New. |
| 175 | `… (C1a): a usage-limit wait does not keep a completed scope pending, declared in time or after the fact …` | Replaces the after-the-fact usage-limit pending case. |
| 188 | `F001-1 reviewer regression (a): …` | New. |
| 211 | `F001-1 reviewer regression (b): …` | New. |
| 234 | `F001-1 the classifier agrees with the context …` | Unchanged. Idle at 25, `waiting-ci` at 31 and 60, `long-running` at 63, idle at 75. |

- **Regression (a)** uses a usage-limit wait with a reset, a result and an outcome. The state is `idle` / `no-pending-work` at outcome plus 60 minutes and plus 24 hours.
  - After a follow-up start three days later, `planProgressRecords` plans no `detected_after_fact` or probable-stall event.
  - `detectGaps` finds no gap between T60 and the follow-up start.
- **Regression (b)** covers an unended CI wait, a follow-up start and a follow-up outcome. The task is not pending after that outcome and is idle at 155 minutes and 24 hours. A new CI wait after it counts again.

**`tests/progress-runtime.test.mjs`**

- Lines 278 and 319 are the two existing F001-1 CLI tests. I did not change them. They are exact CI sequences, and the CI wait starts after the outcome, so they stay valid under C1a. The only edit in that area is the header comment at lines 256–257, which now cites C1a.
- New helpers are `putTaskFile` at line 366, `FOLLOW_UP_START` and `FOLLOW_UP_OUTCOME`.
- Three new tests, with their line ranges:
  - **Lines 374–396, `F001-1 (C1a) a command, device or usage-limit wait opened after the outcome leaves the task idle; a user wait is pending until it ends`.**
    - A command, device or usage-limit wait after the outcome gives `idle` / `no-pending-work` at 40, 120 and 24 h.
    - A user wait opened after the outcome gives `waiting-user` until it ends, then idle.
  - **Lines 397–427, `F001-1 reviewer regression (a) through the CLI …`.**
    - Dispatch T0, usage-limit start with reset T50 at T5, result T55, outcome T60. `--now` at T120 and at 24 h gives exit 0, `idle` / `no-pending-work`, `open_wait` null and `recovery_action` null.
    - After a follow-up start at three days, the state is not `probable-stall`.
    - `would_record` is at most 1, so only the current state is planned and there is no retroactive gap.
    - The `--now` answer at T120 is unchanged.
  - **Lines 428–451, `F001-1 reviewer regression (b) through the CLI …`.**
    - An unended CI wait gives `waiting-ci` at 60 and `long-running` at 90, and still `long-running` at 95, before the follow-up starts.
    - After the follow-up start at T100 and its outcome at T150, the state is not idle at 125. It is `idle` / `no-pending-work` with `open_wait` null at 155 and 24 h.
    - A new CI wait at T200 gives `waiting-ci` / `ci-pending` at 201, then idle after its end at T240.

**Things to watch when the tests run**
- `would_record` in the CLI output is a count of planned events. My `<= 1` assertion in regression (a) assumes the planner emits only the current-state event for that history. If that is wrong, the assertion fails and I will report it verbatim.
- The follow-up outcome evidence path is `follow-ups/F001/outcomes/001.md`. That is the path the recorder requires, so it is not `outcomes/002.md`. The CLI tests write that file.
- Regression (a) does not use `--record`. The recording clock is later than the fixed T-times, and a later fixed-time follow-up record would then come before it.
