F001 repair round 1 of 2 for finding F1 (follow-ups/F001/agents/035-reviewer-f001-result.md). Decision F001-C1a in follow-ups/F001/review-dispositions-r1.md replaces F001-C1. You own tools/workflow/progress.mjs only.

Change taskProgressContext so that, after the outcome of the current scope, only a `ci` or `user` wait whose start record lies after that outcome counts as pending until its end record:
- keep a set `afterOutcome` keyed as now (kind + '\u0000' + (ref ?? '')).
- On a follow-up start (scope change) and on the current scope's outcome record: clear it.
- On a progress wait start of kind ci or user while `outcome` is true: add the key (the after-the-fact usage-limit special case no longer matters for these kinds; keep the code simple). On a wait end of any kind: delete the key.
- pending = active.size > 0 || !outcome || afterOutcome.size > 0. Drop the old all-kinds `declaredOpen` set.
- Update the doc comment (F001-C1a: which waits count, and that waits opened before the outcome or of other kinds do not keep a completed scope pending) and the `no-pending-work` reason text accordingly (e.g. "no CI or user wait opened after the outcome is open"); reason code unchanged.
Do not edit tests (W-tests is updating them in parallel to the same decision). Run only `node --check tools/workflow/progress.mjs`; report the diff summary. Join condition: diff summary and node --check result.
