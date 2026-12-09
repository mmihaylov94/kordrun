<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
# F001 reproduction report: the new tests fail on the unchanged code, as expected

On unchanged production code (HEAD `5fe4fb1`, no changes under `tools/`) all 6 new F001-1 tests fail, and each fails at the CI-wait assertion rather than in the setup. I did not run the full suite or edit any production file.

## Tests added
**`tests/progress-classifier.test.mjs`:** shared helpers at lines 93-95, then four unit tests.
- **Lines 97-123, `taskProgressContext`: a CI wait opened after the final outcome is pending while open.** It checks `pending` and `pending_at` before the wait (25 min), at its start (30), 1 min in (31), 33 min in (63), just before the end (69.9), at and after the end record (70, 80), plus the unchanged no-wait behavior and `phase`/`start`.
- **Lines 125-147, any declared wait kind (`ci`, `command`, `device`, `user`) open after the outcome is pending.** Waits are keyed by kind and ref, so closing one of two leaves the task pending. A wait opened and closed before the outcome changes nothing.
- **Lines 149-162, a usage-limit wait declared after the fact whose reset had already passed does not keep the task pending.** The same declaration with a reset still ahead stays pending until its end record.
- **Lines 164-180, the classifier agrees with the context:** idle at 25, `waiting-ci` / `ci-pending` at 31 and 60 (the threshold itself), `long-running` / `ci-long-running` at 63, and idle with `open_wait` null after the end.

**`tests/progress-runtime.test.mjs`:** helper `completedTask` at lines 260-276, then two CLI tests.
- **Lines 278-317, the exact sequence through `runtime progress --now T(n)`.** The history is dispatch (T0), result (T10), outcome (T20) with `outcomes/001.md` written, then a `progress` record opening a `ci` wait at T30, and its end at T70.
  - A completed task with no wait is idle with `open_wait` null.
  - At 25 (before the wait) it is idle.
  - At 31 (1 min in) and at 60 it is `waiting-ci` / `ci-pending`, with `open_wait.kind` `ci` and a non-null `open_wait`.
  - At 63 (33 min in) it is `long-running` / `ci-long-running`, with `open_wait` non-null and exit 0.
  - At 24 h it is still `long-running`, and `wait_ms` is counted with the measures identity holding.
  - After the end it is idle / `no-pending-work` with `open_wait` null, and earlier times keep their earlier answers.
- **Lines 319-359, `--record` transitions.**
  - Case (a): the wait opens at the real clock, and `--record` appends the sequence idle, `waiting-ci` (previous idle, `ci-pending`), then idle (previous `waiting-ci`, `no-pending-work`). A repeat `--record` appends nothing, and no session, agent or model identifiers are stored.
  - Case (b): a wait opened in the past is recorded as `long-running` (`ci-long-running`), then idle after its end. `status.md` shows "Last recorded state: idle".

## Command and failing output
Command, run once: `node --test --test-name-pattern="F001-1" tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs`. Result: exit 1, 6 tests, 0 pass, 6 fail. Excerpts:

| Test | First failing assertion |
|---|---|
| CLI `--now` | `{"state":"idle","open_wait":null}`: actual `['idle','no-pending-work']`, expected `['waiting-ci','ci-pending']` (line 291, the 1-minute point) |
| CLI `--record` | actual `[['idle',null],['idle','idle']]`, expected `[['idle',null],['waiting-ci','idle']]` (line 329) |
| `taskProgressContext` | "an open CI wait after the outcome keeps the task pending": `false !== true` (line 106) |
| declared wait kinds | message `ci`: `false !== true` (line 128) |
| usage-limit | `false !== true` (line 156, the reset-still-ahead case) |
| classifier agrees | actual `['idle','no-pending-work']`, expected `['waiting-ci','ci-pending']` (line 171) |

The setup assertions before each failing line passed. These include the completed task being idle, idle before the wait opens, and the "reset had already passed" half of the usage-limit test. So the failures are the reproduced defect (idle with no open wait while the CI wait is open), not fixture errors.

Only the two test files changed.
