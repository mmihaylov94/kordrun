# F001 runtime repair round 1 (D036, W-impl-runtime, resume)

Review: follow-ups/F001/agents/035-reviewer-result.md. Dispositions: follow-ups/F001/decisions/003-review-dispositions.md.
Fix M1, M2, m1, m2, m3 and m4 exactly as decided, in your files: audit-sync.mjs, task-record.mjs, task-files.mjs and, if
needed, plugin-runtime.mjs. Keep crash windows (a)-(g) safe. Do not edit tests; W-tests adds the m5 tests concurrently.
Tell me any new export or output field the tests need. Verify with tests/audit-sync.test.mjs, tests/audit-optout.test.mjs
and tests/audit-invariants.test.mjs on Windows, once each, after your edits. Report changed files and exact counts.
