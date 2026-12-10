# Runtime implementer resume (D011, W-impl-runtime, resume of D007)

Continue your assignment (agents/007-impl-runtime-prompt.md) from where you stopped (the tree-aware lock location in
task-record.mjs). Changed facts:
- The service package landed: agents/006-impl-service-result.md. Note its open questions: `audit_id` and `machine_id`
  must be lowercase UUIDs from randomUUID(); the batch body accepts optional `batch_seq` and `batch_uuid`; registration
  errors are 400/422 `invalid-request`; `serve` prints one JSON line with `listen_port` when ready.
- The test writer reports (agents/009-tests-result.md) a defect in your code: `taskFiles(...).path(taskPath, '../escape')`
  does not throw; `path()` must refuse `..` segments and anything resolving outside auditRoot. Fix it.
- Committed invariants tests already expect: the §5.5 `<!-- kordrun:central-audit -->` skill/doc blocks, audit-sync.mjs in
  the plugin artifact runtime list, the source scan with no new `join(root, taskPath`-style matches outside the allowlist,
  and the conditional `kordrun status` "audit sync" section. Read tests/audit-invariants.test.mjs and
  tests/audit-optout.test.mjs to match exact expectations (do not edit tests).
Priorities if turns run short: (1) audit-sync.mjs runtime commands and the start/record/resume/bind/hook opted-in paths,
(2) lock/path fixes and the source-scan cleanup, (3) kordrun status section, (4) skill/doc blocks. Report precisely what
is done and what remains, with focused test results (exact commands and counts).
