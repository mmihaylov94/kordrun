# F001 plan (revision 1)

Findings (follow-ups/F001/prompt.md) and the settled design:

F1 Request identity.
- Code: tools/workflow/audit-sync.mjs:344 (requestRow) hashes the whole canonical event, so the same Claude request
  with a different collector event_id or received_at gets a new source_key and a second row.
- Fix: a shared, dependency-free `requestSourceKey(event)` in tools/workflow/audit-hash.mjs.
  - With a text request_id: sha256Raw(UTF-8 "kordrun-request-v1\nrequest:" + request_id).
  - Else with a text client_request_id: sha256Raw(UTF-8 "kordrun-request-v1\nclient:" + client_request_id).
  - Else the existing full canonical-event hash, a distinct observation.
- These are the same identity rules as audit-report.mjs requestIdentity. The client uses it.
- The service (service/lib/ingest.mjs) refuses a request whose raw carries request_id or client_request_id but whose
  source_key differs from requestSourceKey(raw), with 422 request-key-mismatch.
- ON CONFLICT (project_id, source_key) DO NOTHING keeps one row across uploads, so tokens are counted once.

F2 Revisions through outages.
- Code: pendingSet uploads only the current file bytes, so intermediate revisions written during an outage are lost.
- Fix:
  - A durable per-task revision journal in the sync store, under sync/<task>/. Each document revision the runtime
    writes for a central task is fsynced there with its bytes before any upload or backoff.
  - At sync start, the current scan also journals any file whose bytes differ from the last journaled or acknowledged
    revision; agents write some files directly.
  - Batches carry journal revisions in journal order, at most one revision per path per batch, and later revisions
    of a path go in later batches.
  - Acks advance per revision.
  - The service needs no change: each batch appends a revision.

F3 sync verify.
- Code: verifyTask compares documents only.
- Fix:
  - New service route GET /v1/projects/{p}/tasks/{auditId}/request-keys?after=<key>&limit=<n>. It returns
    {source_keys: [sorted], next_after: key|null}, is paged with limit at most 10000, and enforces project boundaries
    like the other task routes.
  - verifyTask compares the locally observed request source keys (telemetry) with the stored keys. It is incomplete
    when any are missing.
  - It is also incomplete when outbox batches or journal revisions are pending, a batch is rejected, or files are blocked.
  - Output gains requests {local, stored, missing} and pending {documents, revisions, requests, outbox, rejected,
    blocked}.
  - It also gains a constant capture_coverage note: verify compares only events this machine observed; it does not
    prove that Claude emitted, or the collector received, every event.

F4 Slug reuse.
- Code: the tasks table has UNIQUE (project_id, slug), and ensureTask has a 409 slug-conflict.
- Fix:
  - Drop both, and lock by audit ID instead of slug. Migration 0001 is edited in place: it is unreleased and was
    applied only to throwaway clusters, never to kordrun. The template checksum test is updated (decisions/F001-001).
  - Keep audit-id-conflict for the same audit ID with a different slug or workflow.
  - Slug lookups return every task with that slug, ordered by created_at then audit ID.
  - The client index is keyed by task ID (date-slug), so two tasks never share a store folder.

Ownership:
- W-impl-service: service/**.
- W-impl-runtime: tools/workflow/{audit-hash,audit-sync,task-files,plugin-runtime,task-record}.mjs, tools/cli/**.
- W-tests: tests/**.
- W-docs, after the code joins: docs/AUDIT_BACKEND.md and the sync parts of docs/USER_WORKFLOWS.md.

Acceptance:
- One request row per request_id, then per client_request_id, across separate uploads and different event IDs or
  recording times; tokens are counted once; requests with neither stay distinct.
- Revisions A, B and C saved during one outage reach PostgreSQL in order after the service returns and the client
  restarts.
- verify reports incomplete while requests are missing or uploads are pending, rejected or blocked, and complete only
  after everything is stored; the capture_coverage note is present.
- Two tasks with the same slug on different dates both start and sync through the runtime and are retrievable by
  their audit IDs; same audit ID with a different slug or workflow still gives 409.

Checks: one scoped route at the stable snapshot.
- Linux (WSL, throwaway PostgreSQL 18, require mode) and Windows (throwaway cluster from the installed binaries):
  - audit-schema, audit-service, audit-e2e-feature, audit-e2e-bug
  - audit-sync, audit-service-unit, audit-invariants, audit-optout, audit-config
- validate.mjs and the shard check.
- No connection to kordrun.
- Hosted CI on the final head.
