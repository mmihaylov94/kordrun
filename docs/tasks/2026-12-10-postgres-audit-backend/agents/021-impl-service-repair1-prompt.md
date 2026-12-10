# Service implementer, repair round 1 (D021, W-impl-service)

Review: agents/019-reviewer-result.md; dispositions: decisions/004-review-dispositions.md. Fix in service/** only:
- Minor 7: credential issue fsyncs the `--out` file before close; if writing the file fails after the database commit,
  insert a revocation for that credential (reason `out-write-failed`) and exit non-zero naming only the key_id; fix the
  comment accordingly.
- Nit: `replication: false` (not undefined) in pg-config.mjs.
Verify: `node --test tests/audit-service-unit.test.mjs` on Windows and the real-PostgreSQL service file in WSL with the
command in agents/014-impl-service-fix-prompt.md (WSL Node directly, not npm). Report exact counts.
