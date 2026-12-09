<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
# F001 repair round 1 report (W-impl-a): decision F001-C1a in place

`taskProgressContext` now follows F001-C1a, and `node --check tools/workflow/progress.mjs` passes. As instructed, I ran no tests.

## Diff summary (`tools/workflow/progress.mjs` only)
The file now differs from HEAD by 19 lines added and 8 removed. Inside `taskProgressContext`:
- **New set:** the all-kinds `declaredOpen` set is gone. It is replaced by `afterOutcome`, keyed as before (`kind + '\u0000' + (ref ?? '')`).
- **Clearing:** a follow-up start (scope change) clears it, and so does the current scope's outcome record.
- **Adding:** a `progress` wait start adds its key only when its kind is `ci` or `user` and the outcome of the current scope is already recorded. The after-the-fact usage-limit special case is dropped from this function.
- **Removing:** a wait end of any kind deletes the key.
- **Pending at each record time** is now `active.size > 0 || !outcome || afterOutcome.size > 0`, so `pending_at` keeps working as before.
- **Doc comment:** it now states the F001-C1a rule: only a `ci` or `user` wait started after the current scope's outcome, with no end record yet, counts. Waits opened before the outcome, and waits of other kinds, do not keep a completed scope pending. A follow-up start or the scope's outcome clears the set.
- **`no-pending-work` text:** it now reads "No pending work: no dispatch is awaiting its result, a final outcome is recorded for the current scope and no CI or user wait opened after the outcome is open." The reason code is unchanged.
- **Unchanged:** phase tracking, implicit agent waits, `waitsFromRecords` and the classifier.

This time the file was edited through a script file rather than shell escaping, and I checked that it contains no NUL byte.

## Doc impact
The `docs/USER_WORKFLOWS.md:753` row I proposed in the last report should change to match: `| idle | No pending work: no dispatch awaits its result, the current scope has its final outcome, and no CI or user wait opened after that outcome is open | Nothing |`.
