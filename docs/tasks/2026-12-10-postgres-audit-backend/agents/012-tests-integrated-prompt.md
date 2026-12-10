# Test writer resume (D012, W-tests) — sync, e2e and list updates

## Changed behavior
The runtime slice landed: agents/011-impl-runtime-result.md (read its "What was built", deviations and open items).
Commands: `runtime sync <task-dir>`, `sync --all`, `sync status`, `sync verify <task-dir>`, `summary <task-dir> [--write]`;
JSON outputs gain `audit_sync` for opted-in tasks; `record` prints one stderr line; test hook
`KORDRUN_TEST_SYNC_EXIT_AFTER=outbox|send|ack` exits 75; audit ID lives in `<store>/projects/<id>/index/<task-id>.json`;
`resolveAuditCentral` flags use dotted leaf names. A working smoke script exists at
C:\Users\mmiha\AppData\Local\Temp\claude\s\342734756274\scratchpad\smoke\smoke.mjs (reference only; do not commit it).

## Relevant files
tools/workflow/audit-sync.mjs, task-files.mjs, audit-central-config.mjs, plugin-runtime.mjs; service/** (landed earlier);
tests/pg-harness.mjs and your existing audit-* files.

## Existing coverage
Your six files plus audit-service. Missing: audit-sync, audit-e2e-feature, audit-e2e-bug (plan revision §5.2 crash
windows (a)-(g), A→B→A, request acks, rejected handling, blocked oversize files, scanners ignore the summary, conditional
status, audit-task-not-local, audit-sync-unavailable; §7.2 entry-point table, clean-repository assertion, cross-project
denial, outage+restart, replay, complete retrieval without duplicates, separate model/effort columns, unknown tokens NULL).

## Scoped test command
Write the three files, then fix the list-enumerating existing tests the runtime change requires: tests/config-v2.test.mjs
(2 tests assert only versions 1 and 2 are supported: update for version 3 without weakening the other assertions) and
tests/plugin.test.mjs ("artifact identity ignores checkout CRLF differences" copies a fixed runtime file list: add the
four new modules and the v3 schema). Investigate why the `kordrun status` byte-identity test in audit-optout skipped
locally (77db725 is the branch base and is in this clone; likely the git archive/tar step on Windows) and make it run on
Windows and Linux without skipping when the commit exists. Run each new/edited file once with `node --test <file>` (real
PostgreSQL files skip locally for now) and confirm `node scripts/test-shards.mjs check` passes. Report per file with
exact counts.
