# F001 plan

## Requested delta

Finding F001-1 (user report): after the final outcome is recorded (outcome before publication), a later `progress` record that opens a CI wait is ignored by `taskProgressContext` in `tools/workflow/progress.mjs`: pending is `active.size > 0 || !outcome`, so with all agents returned and an outcome recorded the task is not pending and `runtime progress` reports `idle` / `no-pending-work` with `open_wait: null`, while `measures.wait_ms` keeps growing.

## Decision F001-C1

An explicitly declared wait (a `progress` record with `wait.action: start`, any kind) that is open at a time is pending work at that time, also after the outcome of the current scope. The open set mirrors `waitsFromRecords`: keyed by kind and ref, opened at its start record, closed at its end record, and a wait declared after the fact whose reset had already passed when recorded never stays open. Times are the record times (recorded_at), so `pending_at(time)` still answers for the records recorded at or before that time. Implicit agent waits are unchanged (dispatch/result already count). Rationale: the request names the CI wait; the same defect applies to any declared wait, and a declared wait is the coordinator stating that work is outstanding. With no open declared wait the existing rule is unchanged (completed task => idle). The outcome-before-publication sequence is unchanged; no recorder rule changes.

## Acceptance

- A1: CLI `runtime progress --now`: after dispatch/result, outcome, then a `progress` record opening a `ci` wait: within `ci_long_running_minutes` (default 30) the state is `waiting-ci` / `ci-pending` with `open_wait.kind = ci`; at 1 and 33 minutes (the user's reproduction points) `waiting-ci` then `long-running` / `ci-long-running`, open_wait visible in both.
- A2: after the CI wait's end record, with nothing else pending: `idle` / `no-pending-work`, open_wait null.
- A3: `--record` on that sequence appends progress-state transitions (waiting-ci, long-running, idle as the clock allows) — the test uses history in the past or fixed times so the outcome is deterministic.
- A4: a completed task with no open wait still reports `idle` (existing tests keep passing).
- A5: unit test of `taskProgressContext` including `pending_at` before/inside/after the wait.
- Focused suites pass: tests/progress-classifier.test.mjs, tests/progress-runtime.test.mjs (and the other progress-related suites the test writer identifies).

## Ownership

- W-tests (resume a7638048a2bc83986): tests/progress-runtime.test.mjs, tests/progress-classifier.test.mjs. Writes the failing regression first on unchanged code (reproduction), later sole runner of the focused suites.
- W-impl-a (resume a93d32439d5d195f8): tools/workflow/progress.mjs only (and its doc comment). Docs: one sentence in docs/USER_WORKFLOWS.md diagnostics section if it states the idle rule (implementer checks; coordinator owns audit files).
- W-reviewer (resume aad0f0d43146e9c98): independent review of the diff, tests and actual check output.

## Checks

Focused: `node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs` plus any suite that imports progress.mjs. Whole `npm run check` is not rerun locally for this one-function change (FOLLOW_UP: affected checks per stable snapshot); hosted Linux and Windows required checks run the full suite on the final head.
