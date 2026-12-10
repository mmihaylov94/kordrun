# F001 targeted re-review (D039, W-reviewer, resume)

Repair round 1 for your findings in agents/035. Dispositions: decisions/003.
- Runtime: agents/036-impl-runtime-repair-result.md. tools/workflow/audit-sync.mjs only.
- Tests: agents/037-tests-repair-result.md.
- Docs: agents/038-docs-repair-result.md.
- Snapshot: fingerprint b7fa1f09560a6f1ba6d1af9fa516617378f2b9d3c19d3fbe96b7a464b4beaa25 (follow-ups/F001/evidence/003). Compared with your review snapshot, only audit-sync.mjs,
  tests/audit-sync.test.mjs, tests/audit-service-unit.test.mjs and docs/AUDIT_BACKEND.md changed.
Confirm or reopen M1, M2, m1-m5 and the nit. M2 deletes the journal entries and keeps their bytes in the rejected batch
file rather than moving entries into rejected/; judge whether that meets the decision. Check that the journal lock
cannot deadlock or lose a revision.
The coordinator is running the scoped route at this snapshot: a Linux full check and the Windows real-PostgreSQL files.
Results follow. Read-only. A short report with file:line evidence and the gate.
