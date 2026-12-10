# F001 runtime repair round 2 (D040, W-impl-runtime, resume)

Re-review: follow-ups/F001/agents/039-reviewer-rereview-result.md. Dispositions: decisions/004-rereview-dispositions.md
(the last repair round). Fix N1, N2, N3 and the m1 and m3 residuals exactly as decided, in tools/workflow/audit-sync.mjs,
and in task-record.mjs only if the lock helper there must change. Keep crash windows (a)-(g) safe and the M1 and M2
behavior intact. Do not edit tests; W-tests adds the round-2 tests concurrently. Name any new output field or code.
Verify with tests/audit-sync.test.mjs, audit-optout and audit-invariants on Windows, once each, after your edits. Report
the changed files and exact counts.
