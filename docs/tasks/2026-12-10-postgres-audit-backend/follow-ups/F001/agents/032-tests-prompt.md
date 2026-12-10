# F001 test writer (D032, W-tests, resume)

## Changed behavior
Follow-up F001: follow-ups/F001/prompt.md, plan.md (settled interfaces) and decisions/001. Implementers are writing
the code now: W-impl-runtime in tools/**, W-impl-service in service/**.

## Required regressions (tests/** only)
Write each first so it fails on the current code where practical, and note which ones you saw fail.
- F1:
  - Unit vectors for requestSourceKey in tests/audit-service-unit.test.mjs or audit-sync: request_id first, then
    client_request_id, then the full-event fallback.
  - Fake-service sync, the same request twice with different event_id and received_at across two separate syncs:
    one row is posted or acknowledged.
  - Real PostgreSQL (audit-service or an e2e file):
    - one request row and tokens summed once across two uploads
    - requests with neither identity stay distinct
    - 422 request-key-mismatch
- F2: real PostgreSQL e2e. With the service down, write revisions A, B and C of one central task document through
  the runtime. Restart the client process and the service, sync, then fetch document revisions and assert A, B, C in
  order with their sha256 values.
- F3:
  - With the service storing zero request rows while requests are pending locally, `runtime sync verify` reports
    incomplete with missing requests.
  - After sync it reports complete.
  - It reports incomplete for a rejected batch and for blocked files.
  - capture_coverage is present.
  - The request-keys route pages and enforces project boundaries (403 and 404).
- F4: through the runtime startup and sync path, start two tasks with the same slug on different dates (two task
  IDs). Both sync; both are retrievable by their audit IDs; a slug lookup returns both. The same audit ID with a
  different slug or workflow is still 409.
- Update stale expectations deliberately: the slug-conflict test and the template checksum, for example in
  tests/audit-schema.test.mjs. Do not weaken other assertions.

## Scoped test command
Windows for the non-PostgreSQL files (`node --test <file>`). WSL Linux with WSL node for the real-PostgreSQL files:
`wsl.exe -e bash -lc 'B=$HOME/.local/share/mise/installs/node/22.23.5/bin; export PATH=$B:$PATH LD_LIBRARY_PATH=/tmp/kordrun-pg/root/usr/lib/x86_64-linux-gnu KORDRUN_TEST_PG_BIN=/tmp/kordrun-pg/root/usr/lib/postgresql/18/bin KORDRUN_TEST_PG=require; cd /mnt/c/Users/mmiha/Programming/kordrun && node --test <file>'`
Run your files once after the implementers report, not the full suite. Never connect to kordrun. Report exact counts,
and which new tests failed before the fix.
