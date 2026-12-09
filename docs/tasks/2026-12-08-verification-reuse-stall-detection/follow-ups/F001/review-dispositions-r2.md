# F001 dispositions, repair round 2

Source: the sole runner's check on snapshot a09a98d2… ([agents/039-tests-run-f2-result.md](agents/039-tests-run-f2-result.md)): reviewer regression (b) through the CLI fails at `tests/progress-runtime.test.mjs:446`. After a follow-up's outcome, a new CI wait opened at T200 reads `long-running` / `ci-long-running` at T201 instead of `waiting-ci` / `ci-pending`.

## F2 (part of the F1 finding set): the classifier picks the first open CI wait — accepted, repair round 2 of 2

Cause: `classifyAt` takes `open.filter(wait => wait.kind === 'ci')[0]`, the earliest-started open CI wait, while `waitsFromRecords` is not scoped to the current follow-up, so a CI wait left open in an earlier scope is chosen. The same choice already applied before F001 whenever two CI waits were open; F001-C1a made it reachable after an outcome.

Decision F001-C1b: the classifier chooses the latest-started open CI wait, as it already does for user and usage-limit waits (`latestStarted`). `open_wait` then shows the newest CI wait. Scoping all waits to the current scope was considered and not taken: it changes waitsFromRecords, measures and gap detection for every kind, beyond this finding.

Known limitation (not changed): a CI wait left open with no end record still counts as wait time in `measures.wait_ms` until it is ended, in every scope, and appears among open waits. The user guide already says to record the wait end.

This is the last repair round for this finding set; if the run or review fails again, the round stops at a checkpoint for a user decision.
