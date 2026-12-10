# W-planner (D001): draft plan for the PostgreSQL audit backend and offline sync

Read-only. Nothing was edited. The coordinator saves this as `plan/001.md`.

The brief listed no project skills, so I applied none.

Inputs read:
- `prompts/001.md` (the authority), the brief, `decisions/001-route-escalation.md`, `task.json`, `records/000004.json`
- AGENTS.md, CLAUDE.md, the full roadmap, docs/CI.md, package.json
- `.github/workflows/workflow-tools.yml` and `scripts/test-shards.mjs` (shard model)
- selected parts of `tools/workflow/task-record.mjs`: evidence hashing, lock location, `main`, batch constants
- selected parts of `tools/workflow/plugin-runtime.mjs`: `readTask`, `prepare`, `startPortable`, bind/hook/report/fingerprint, `consumerDeps`, `main`
- `tools/workflow/machine-local.mjs` exports, contract sections 3, 5 and 8
- `tools/cli/main.mjs` dispatch and the `central_sync` hits, `scripts/plugin-package.mjs` runtime list, `scripts/release-pack.mjs`
- `~/.claude/skills/kordrun/docs/AUDIT.md` (excerpts)

I did not read `agent-audit.mjs` (`bindTask`), `audit-report.mjs` internals, `start-task.mjs` or `collector.mjs` beyond grep hits. The items in section 14 that depend on them are verification duties for the implementers, not settled facts.

---

## 1. Scope

**In scope (one PR against main):**
1. Roadmap reorder.
2. PostgreSQL schema and versioned migrations.
3. An in-repo PostgreSQL client.
4. The ingestion and retrieval service with project-scoped credentials.
5. `kordrun audit` admin commands: migrate and credentials.
6. Opt-in offline sync in the plugin runtime, including the durable local store, status and the optional summary.
7. Config schema v3 and machine file v2.
8. Real-PostgreSQL tests on disposable clusters in both required checks.
9. Documentation.

**Exclusions:**
- The live Dayflow and second-project pilot (roadmap step 10).
- Applying migrations to the real `kordrun` database. This PR only documents the command.
- Historical import and removal of repository task folders (step 13).
- pgvector and semantic search (step 17).
- Hosting, daemonizing, backups and retention operations (step 15). The service runs in the foreground only. No scheduled task or systemd unit is installed.
- Any change to `tools/workflow/collector.mjs`, collector services or stores. Changing them would change the F-05 collector identity. The collector's `central_sync: 'not configured'` stays as it is.
- Permission-profile changes, npm publication and a package version bump.
- Live Claude sessions.
- Opting in the Kordrun repository itself, which stays unconfigured.

## 2. Roadmap reorder (exact intent for the docs drafter)

Step numbers stay stable identifiers, so every existing reference ("step 10" = pilot, "steps 11–13" = PostgreSQL) still resolves. GitHub renders an ordered list from its start number and ignores later numbers. So:
- Keep `1.`–`9.` as the existing list.
- Replace items 10–13 with a block titled **"Central audit and pilot — execution order agreed 2026-12-10"**. It contains four bold-led paragraphs in this order:
  - **Step 11 — Design and build the central audit store and service.** Old 11 plus the server part of old 12. Delivered by this task, verified against disposable PostgreSQL only.
  - **Step 12 — Offline synchronization of new audit records.** The local-first part of old 12 plus the sync part of old 13. Delivered by this task with fixture and disposable-PostgreSQL tests.
  - **Step 10 — Pilot the package and the central audit in Dayflow and one different project.** Runs after 11–12. Applies migrations to the owner's `kordrun` database with the documented command. Opts the projects in, issues credentials and runs live feature, bug and follow-up workflows. Includes the collector migration from old step 10.
  - **Step 13 — Import existing history.** Runs after the pilot. Covers Windows/VM captures and saved task audits with provenance and dedupe, reconciliation, a backup outside repositories, then folder removal and optional summaries.
- Continue with a new list starting at `14.`.

Also update:
- the "Audit storage decision" closing paragraph: steps 11–12 are delivered for new records; the folders stay until 13;
- the top Status line;
- the "Not delivered" mentions in the step 5 and step 7 text only where they would become false. Historical text otherwise stays.
- Add a step 11/12 checklist (same columns as steps 6–8) mapping to the acceptance criteria below.

## 3. Database design (schema `kordrun_audit`)

**Migrations:**
- Files live in `tools/audit/migrations/NNNN_<name>.sql`. The first is `0001_audit_store.sql`.
- The only placeholder is `{{app_role}}`, substituted as a quoted identifier from machine-local `app_user`.
- Checksum: `sha256-utf8-lf-v1` of the template text, not the substituted text.
- `kordrun_audit.schema_migrations(version int PK, name text, checksum text, applied_at timestamptz default now(), applied_by text default current_user)`.
- Each migration runs in its own transaction under `pg_advisory_xact_lock`.
- A checksum mismatch on an applied version, a gap, or an unknown applied version refuses everything.

**Roles and grants:**
- The migrator owns the schema and all objects.
- `REVOKE ALL ON SCHEMA kordrun_audit FROM PUBLIC`.
- The app role gets `USAGE` on the schema and `SELECT` on all tables, plus `INSERT` on ingestion tables only.
- No `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES` or `TRIGGER` privileges anywhere, and no `CREATE` on the schema.
- Credentials tables: the app role gets `SELECT` only.
- Defense in depth: a `BEFORE UPDATE OR DELETE` row trigger and a `BEFORE TRUNCATE` statement trigger on every evidence table raise `P0001 'kordrun audit evidence is append-only'`, for the migrator too. A later migration can change that deliberately.
- Primary keys are `uuid DEFAULT gen_random_uuid()`, which needs no sequence privileges.
- Per-task serialization uses `pg_advisory_xact_lock`. No `SELECT … FOR UPDATE`, because that needs the UPDATE privilege.

**Tables.** All carry `ingested_at timestamptz default now()`. Evidence tables carry `batch_id` with a deferrable FK.

| Table | Key columns / constraints |
|---|---|
| `projects` | `id`, `key text UNIQUE` (= `project.id`), `repository_slug`, `created_at` |
| `machines` | `id` (= the local store's `machine_id`, client-generated uuid), `first_seen_at` |
| `api_credentials` | `id`, `project_id FK`, `key_id text UNIQUE` (16 hex), `secret_sha256 text`, `label`, `created_at`, `created_by default current_user` |
| `api_credential_revocations` | `credential_id PK FK`, `revoked_at`, `reason` |
| `tasks` | `id` (= client `audit_id`, stable, path-independent), `project_id FK`, `slug`, `workflow CHECK in (feature,bug)`, `branch`, `tasks_root`, `created_at` (event time), `origin_machine_id`, `task_json jsonb`, UNIQUE(`project_id`,`slug`) |
| `follow_ups` | `id`, `task_id`, `key` (`F001`), `opened_at` (event time, may be null), UNIQUE(`task_id`,`key`) |
| `sessions` | `id`, `project_id`, `task_id NULL`, `session_key`, `machine_id`, UNIQUE(`project_id`,`session_key`) |
| `workers` | `id`, `task_id`, `worker_key`, `role`, `agent NULL`, UNIQUE(`task_id`,`worker_key`) |
| `dispatches` | `id`, `task_id`, `follow_up_id NULL`, `worker_id`, `dispatch_key`, `mode`, `runtime_id NULL`, `configured_model/effort`, `requested_model/effort`, `observed_model/effort` (all NULL = unknown), `record_id`, UNIQUE(`task_id`,`dispatch_key`) |
| `documents` | `id`, `task_id`, `follow_up_id NULL`, `path` (task-relative), `kind`, UNIQUE(`task_id`,`path`) |
| `document_revisions` | `id`, `document_id`, `revision int`, `content bytea`, `size`, `sha256_raw`, `sha256_utf8_lf NULL` (NULL when not UTF-8), `captured_at` (client capture time), `search tsvector NULL`, `correction_of uuid NULL`, `reason NULL`, UNIQUE(`document_id`,`revision`) |
| `records` | `id`, `task_id`, `follow_up_id NULL`, `sequence`, `event_type`, `event jsonb`, `recorded_at` (recorder time from the record), `event_time NULL` (explicit event-time fields only), `evidence_revision_id NULL`, `source_revision_id` (the `records/NNNNNN.json` revision), UNIQUE(`task_id`,`sequence`) |
| `requests` | `id`, `project_id`, `task_id NULL`, `session_id NULL`, `dispatch_id NULL`, `source_key` (sha256 of the canonical source event), `event_time NULL`, `recorded_at NULL`, `agent_type`, configured/requested/observed model and effort, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `duration_ms` (each NULL = unknown, CHECK ≥ 0), `raw jsonb`, UNIQUE(`project_id`,`source_key`) |
| `ingestion_batches` | `id`, `project_id`, `credential_id`, `machine_id`, `idempotency_key`, `request_sha256`, `item_count`, `received_at`, `result jsonb`, UNIQUE(`project_id`,`idempotency_key`). Inserted last in the transaction, so item FKs are `DEFERRABLE INITIALLY DEFERRED` |

**Revisions and corrections:**
- A new revision is created only when the content differs from the document's latest revision. A, B, A yields three revisions.
- `records/*.json` paths are immutable. Different content for an existing sequence is `409 record-immutable`.
- A correction is an appended revision with `correction_of` and `reason`.
- Workflow corrections remain appended records, as in the protocol today.

**Kind classification:** `documentKind(path)` in `tools/audit/ingest.mjs`. Advisory only; the path is authoritative.

| Path | Kind |
|---|---|
| `prompts/` | prompt |
| `clarifications/` | clarification |
| `plan/` | plan |
| `decisions/` | decision |
| `agents/*-prompt.md` | agent-prompt |
| `agents/*-result.md` | agent-result |
| `reviews/`, `critiques/` | review |
| `evidence/` | verification |
| `config/` | config-provenance |
| `outcomes/` | outcome |
| `records/` | record |
| `status.md`, `agents/execution.md` | view |
| `follow-ups/Fnnn/<rest>` | the rule for `<rest>`, with the follow-up link |
| anything else | other |

**Search:**
- `search = to_tsvector('simple', left(text, 1000000))`, computed by the service at insert for UTF-8 revisions, with a GIN index.
- Literal search is `position(convert_to($q,'UTF8') in content) > 0`.
- Both are always filtered by the credential's project. No vectors.

**Reports:** per task:
- documents by kind with revision counts;
- records by type;
- the dispatch table with the three model/effort pairs;
- requests with per-field sums over known values only, plus known and unknown counts per token field;
- follow-ups and batch count;
- time spans: event time, recorded time and ingested time, kept separate.

**Export:** deterministic NDJSON:
- a header line;
- document revisions ordered by path and revision, with base64 content and both hashes;
- records by sequence;
- requests by `source_key`;
- a trailer with counts and the sha256 of the preceding lines.

## 4. PostgreSQL client: an in-repo wire-protocol client (recommended, no alternative proposed)

**Why:**
- An npm `pg` dependency breaks the zero-dependency, offline, script-free package.
- Driving `psql` is unavailable on the Windows host, fragile to parse, and pushes credentials through the environment or command lines.

**Module:** `tools/audit/pg-wire.mjs`.

```
connect({ host, port, database, user, password, ssl: { mode: 'disable'|'require'|'verify-full', ca }, connectTimeoutMs, applicationName }) -> Client
Client.query(text, params = []) -> { rows: object[], rowCount, command, fields }   // extended protocol: Parse/Bind/Describe/Execute/Sync
Client.simple(sql) -> void                                                         // simple Query, multi-statement (migrations only)
Client.transaction(async tx => ...) ; Client.close()
createPool(connectOptions, { max = 4, idleMs }) -> { query, transaction, close }
class PgError extends Error { code /* SQLSTATE */, severity, constraint, table }   // message = server message; never params, password, host or connection string
```

**Behavior:**
- SSLRequest, then `node:tls` upgrade. `require` encrypts without verifying; `verify-full` checks the CA and the host name. `disable` is accepted only for loopback hosts.
- Auth: SCRAM-SHA-256 (RFC 7677) and trust. `md5`, cleartext and GSS are refused with `auth-method-unsupported`.
- Parameters: `null`, string, number, boolean, `Date` (ISO), plain object (JSON text) are sent as text. `Buffer` is sent as a binary-format parameter (bytea).
- Results: text format. Decoding: bytea `\x…` to Buffer, int2/int4 to number, int8 and numeric as strings, bool, json/jsonb parsed, timestamptz as raw text.
- libpq variables (`PGPASSWORD`, `PGSERVICE`, …) are never read.

**Tests** (`tests/pg-wire.test.mjs`, no PostgreSQL; a scripted in-process `net` server):
- framing and split packets;
- the RFC 7677 SCRAM vector and server-signature mismatch refusal;
- trust and SCRAM flows; md5 and cleartext refused;
- `require` with a server `N` reply gives an error;
- parameter encoding, including a binary bytea round trip;
- ErrorResponse mapping to SQLSTATE without parameter or password text;
- connect timeout;
- pool reuse and close.

Real-server coverage is in the schema, service and e2e tests.

## 5. Service and admin commands

**Process:**
- `kordrun audit serve` runs in the foreground with Node `http`/`https` and an app-role pool.
- It shuts down gracefully on SIGINT/SIGTERM.
- It logs JSON lines to stderr: time, method, route template, status, ms, project key, `key_id`, batch id.
- It never logs the Authorization header, bodies, query strings, SQL parameters, the DB host, port or user, or passwords. PostgreSQL errors are logged as SQLSTATE and constraint name only.

**Startup refusals (exit non-zero):**
- the applied migrations differ from the bundled ones (version or checksum);
- `current_user` owns the schema or has `CREATE` on it;
- a non-loopback listen address without both `tls_cert_file` and `tls_key_file`.

**Bind:** the default is `127.0.0.1:4330`, chosen to avoid the collector's 4319/4320.

**Client policy:** the client refuses `http://` to a non-loopback host and honours `ca_file` for `https`.

**Routes** (JSON unless noted; auth is `Authorization: Bearer kordrun-ak1.<key_id>.<secret>`):

| Route | Purpose / result |
|---|---|
| `GET /v1/health` (no auth) | `{status, service_version, schema_version}` |
| `POST /v1/projects/{p}/tasks` | Startup registration. Body `{audit_id, slug, workflow, branch, tasks_root, created_at, machine_id}`. 201 created, 200 identical, 409 `slug-conflict` or `audit-id-conflict` |
| `GET /v1/projects/{p}/tasks?slug=` | Resume lookup: `[{audit_id, slug, workflow, branch, created_at}]` |
| `GET /v1/projects/{p}/tasks/{audit_id}` | Resume index: task, follow-ups, `documents:[{path, kind, latest_revision, sha256, sha256_utf8_lf, size}]`, `record_count`, `max_sequence` |
| `POST /v1/projects/{p}/batches` | Append (below) |
| `GET …/tasks/{id}/records?after=<seq>&limit=<n≤1000>` | `{records:[{sequence, event_type, event, recorded_at, event_time, evidence:{path, revision, sha256}|null}]}` |
| `GET …/tasks/{id}/documents` | Every document with its revisions (metadata) |
| `GET …/tasks/{id}/documents/{path…}?revision=<n>` | Raw bytes (`application/octet-stream`), headers `X-Kordrun-Sha256`, `X-Kordrun-Sha256-Utf8-Lf`, `X-Kordrun-Revision` |
| `GET …/tasks/{id}/report` | Section 3 report |
| `GET …/tasks/{id}/export` | `application/x-ndjson` (section 3) |
| `GET /v1/projects/{p}/search?q=&mode=literal\|fulltext[&task=]` | `[{audit_id, path, revision, revision_id}]` |

**Batch body:**

```json
{ "schema_version": 1, "idempotency_key": "<64 hex>", "machine_id": "<uuid>",
  "client": { "runtime": "kordrun-bootstrap-v1", "version": "<package version>" },
  "task": { "audit_id", "slug", "workflow", "branch", "tasks_root", "created_at" },
  "documents": [ { "path": "prompts/001.md", "content_base64": "...", "size": 123, "sha256": "<raw>", "sha256_utf8_lf": "<hex>|null", "captured_at": "<iso>" } ],
  "requests":  [ { "source_key": "<64 hex>", "session_id", "event_time", "recorded_at", "agent_type", "dispatch_key": null,
                   "configured_model", "configured_effort", "requested_model", "requested_effort", "observed_model", "observed_effort",
                   "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "duration_ms", "raw": {} } ] }
```

**Batch response (200):**

```json
{ "batch_id", "status": "accepted"|"replayed",
  "documents": [{"path","sha256","revision","revision_id","new"}],
  "records": [{"sequence","record_id"}],
  "requests": {"inserted","existing"} }
```

**Validation, all-or-nothing in one transaction under an advisory lock on (project, idempotency key) and on the task:**
- Every path passes the task-record `pathOK` rules (no `..`, `\`, `:`, reserved names) and is not a `.lock`, `.lock.break` or `.tmp` file.
- Each document is at most 2 MiB; the body is at most 32 MiB; at most 500 documents and 5000 requests.
- The service recomputes `sha256` and `sha256_utf8_lf` and rejects a mismatch with 422 `hash-mismatch`.
- `records/NNNNNN.json` must parse with `schema_version` 1 and `sequence` equal to the file number. A non-null `evidence` must match a stored or same-batch revision of `evidence.path` whose `sha256_utf8_lf` equals `evidence.sha256` with algorithm `sha256-utf8-lf-v1`; otherwise 422 `evidence-missing`. Workers, dispatches and follow-ups are derived with `ON CONFLICT DO NOTHING`.
- The task is registered implicitly if absent. A task that belongs to another project is 404.
- The same idempotency key with the same `request_sha256` returns the stored result with `replayed`. With a different hash it is 409 `idempotency-conflict`.

**Errors:** `{error, message, details}` with no secrets.

| Status | Codes |
|---|---|
| 400 | `invalid-batch` |
| 401 | `unauthenticated`, `credential-revoked` |
| 403 | `project-mismatch` (URL project differs from the credential's project) |
| 404 | `not-found` (also for other projects' resources, so their existence does not leak) |
| 409 | `slug-conflict`, `idempotency-conflict`, `record-immutable` |
| 413 | `too-large` |
| 422 | `hash-mismatch`, `evidence-missing`, `invalid-record` |

**Credentials (recommended; owner question Q2):**
- Admin subcommands of the migration tool, connecting as the migrator:
  - `kordrun audit credential issue --project <key> --label <text> --out <abs file> [--repository <owner/name>]` (creates the project row if missing)
  - `kordrun audit credential revoke --key-id <id> --reason <text>` (inserts a revocation)
  - `kordrun audit credential list --project <key>` (key IDs, labels, dates)
- The token is `kordrun-ak1.<16 hex key_id>.<43-char base64url secret>`, from 32 random bytes.
- The database stores `sha256(secret)`, compared with `timingSafeEqual`.
- The secret is written only to `--out`: exclusive create, mode 0600 on POSIX, refused inside a Git repository, never printed.
- The file is the credential file: `{"schema_version":1,"kind":"kordrun-audit-credential","project":"<key>","credential":"<token>"}`.
- The app role can only read credentials, so a compromised service cannot mint them.

**Migration commands:**
- `kordrun audit migrate --status` is read-only: applied and pending versions with checksums, nothing about the connection.
- `kordrun audit migrate` applies pending migrations.
- Both connect as the migrator. They refuse unless `current_database()` equals the configured name and `current_user` owns the database.
- In a checkout the same commands are `node bin/kordrun.mjs audit …`.

## 6. Configuration

**Opt-in (recommended; owner question Q1): committed project config, `schema_version: 3`.**
- v3 is v2 plus `audit: { "storage": "repository"|"central", "summary": boolean }`, with defaults `repository` and `false`.
- Why committed:
  - contract section 5 forbids machine-local layers from setting project policy;
  - a per-machine opt-in would split one project's audit between Git folders and the store.
- Opt-in needs a configured project, because `project.id` is the central project key.
- Effective resolution gains `effective.audit` for v3 only. v1 and v2 resolve byte-identically.
- New schema file: `docs/workflow-config/project-config.v3.schema.json`. It is added to the plugin `assetFiles`.

**Machine file `schema_version: 2`** (v1 files keep resolving). It adds one optional object:

```json
"audit_central": {
  "sync_dir": "<abs>", "credential_dir": "<abs>", "service_url": "http://127.0.0.1:4330", "ca_file": "<abs>",
  "service": { "listen_host": "127.0.0.1", "listen_port": 4330, "tls_cert_file": "<abs>", "tls_key_file": "<abs>" },
  "database": { "host": "<host>", "port": 5432, "name": "kordrun", "sslmode": "verify-full", "ca_file": "<abs>",
                "app_user": "kordrun_app", "app_password_file": "<abs>",
                "migrator_user": "kordrun_migrator", "migrator_password_file": "<abs>" } }
```

- Pointers: `/machine/audit_central/...`.
- Only `sync_dir` gets an environment variable, `KORDRUN_AUDIT_SYNC_HOME`, alongside `KORDRUN_AUDIT_HOME`. Everything else comes from the file. Tests use `KORDRUN_MACHINE_FILE`.
- Default `sync_dir`: `%LOCALAPPDATA%\Kordrun\audit-sync` or `$XDG_DATA_HOME/kordrun/audit-sync`.
- Default `credential_dir`: `%APPDATA%\Kordrun\credentials` or `$XDG_CONFIG_HOME/kordrun/credentials`, holding files named `<project.id>.json`.
- The existing test guard removes defaults.
- Password, CA, TLS and credential files must be regular files outside every repository. On POSIX a group- or world-readable password or credential file is refused. On Windows the ACL guidance is in the docs.
- Values are recorded only as source labels with `<redacted>`.

## 7. Offline sync in the runtime (`tools/workflow/audit-sync.mjs`)

**Store layout:**

```
<sync_dir>/layout.json                         {kind:"kordrun-audit-sync-store", schema_version:1, machine_id:<uuid>}
<sync_dir>/worktrees/<sha256(pathKey(root))[:24]>.json   {project, registered_at}   (hook lookup; no config load)
<sync_dir>/projects/<project.id>/project.json  {project, repository_slug}
  tree/kordrun-audit-tree.json                 marker
  tree/<tasks.root>/<task-id>/...              the task directory, byte-for-byte today's format (task.json gains "audit":{"storage":"central","audit_id"})
  index/<task-id>.json                         {audit_id, task_path, created_at}   written before any task file
  locks/<name>.lock                            task write lock for tree tasks
  bindings/ , capture/                         session bindings; hook events when no registered user collector store
  sync/<task-id>/outbox/<batch-id>.json        exact batch body (content included), atomic: tmp + fsync + rename
  sync/<task-id>/acks.jsonl                    {path, sha256, revision, batch_id, acked_at} append + fsync; torn last line ignored
  sync/<task-id>/state.json                    {last_success_at, last_error, backoff_until, conflict}
```

**Root split** (the core runtime change, in `plugin-runtime.mjs`):
- Every command resolves `{ repoRoot, auditRoot }`. For an opted-in project `auditRoot` is `<project>/tree`; otherwise `auditRoot === repoRoot`, which is the unchanged path.
- Git operations use `repoRoot`. Task files use `auditRoot`. This covers `readTask`/`taskAt` file reads, `initializeTask`, recorder `main`, `writeTaskFile` and the rest of the `consumerDeps` file operations, `listBranchTasks`, report and progress.
- `task-record.mjs`:
  - `lockLocation` uses `<tree>/../locks` with the label `<audit-store>/locks/<name>.lock` when the marker exists;
  - record and evidence writes in a tree are fsynced through an exported `durableWrite`;
  - `main` accepts an `auditRoot` option.

**Coordinator reference:**
- The task handle stays `<tasks.root>/<task-id>` for every command.
- `start` and `resume` JSON add `audit: {storage:"central", audit_id, audit_dir:<abs>, sync:{status, pending}}` for opted-in tasks only.
- The coordinator writes evidence files under `audit_dir`. Plugin docs and skills say so for opted-in tasks.

**Hook:**
- When the project store has no binding, the hook checks the worktree registration and reads bindings and `task.json` from the tree.
- Events go to the registered user collector store as today, otherwise to `capture/`, never to the checkout.
- The hook still never loads configuration.

**Upload:**
- Scan the task directory for regular files up to 2 MiB, excluding `*.lock`, `*.lock.break` and `*.tmp`.
- The pending set is every (path, raw sha256) not in the acks. Order: non-record documents first, then records ascending.
- Telemetry comes from the read-only collector store (`audit-report.collectSources`): request rows for the task's bound sessions, with `source_key` = sha256 of the canonical event JSON and absent token fields kept as `null`.
- Batches: up to 200 documents or 16 MiB. `idempotency_key = sha256(audit_id + "\n" + canonical item list)`.
- Unacknowledged outbox batches are resent verbatim first. Acks are written after a 200 response.
- Failure moves to backoff: 1, 2, 4 … capped at 15 minutes.

**Triggers:**
- Best-effort automatic sync after start, record (single and batch), resume, override, `progress --record`, verify run evidence and summary. Connect timeout 2 s, total 10 s, skipped while in backoff.
- It never changes the exit code or the existing stdout of these commands. JSON commands gain an `audit_sync` field (opted-in only). `record` prints one stderr line.
- Explicit sync ignores backoff:
  - `runtime sync <task-dir>`
  - `runtime sync --all` (every task of the current project in the store)
  - `runtime sync status` (JSON per task: pending files, pending requests, outbox batches, `last_success_at`, `last_error`, `backoff_until`, `conflict`)
  - `runtime sync verify <task-dir>` (central index vs local hashes: complete, missing or mismatched)
  - `runtime sync export <task-dir> --out <file>`

**Startup and resume:**
- When online, `start` registers the task before the branch switch. A `slug-conflict` refuses with exit 3 `audit-slug-conflict`. Offline start proceeds, and a later conflict is flagged in status.
- `resume` with no local copy hydrates from the service: index, then documents verified against the hashes, then acks written. If the service cannot be reached it gives exit 3 `audit-unavailable`.
- An opted-in project with no resolvable `sync_dir` refuses start and resume with exit 3 `audit-sync-unavailable`, and nothing is written.

**Status:** `syncStatus({ syncDir })` is exported for `kordrun status`, which prints an "audit sync" section: pending items and tasks, last upload, last error code, service configured or not. It makes no network call.

**Summary:**
- `runtime summary <task-dir> [--write]` renders `<tasks.root>/<task-id>.md` in the checkout. It is written automatically after each outcome record when `audit.summary` is true.
- It is a file directly under tasks.root, so the existing fingerprint exclusion `<tasks.root>/` covers it.
- Content is deterministic:
  - a marker comment;
  - audit ID, project, workflow, branch, start;
  - a `kordrun-audit://<project>/tasks/<audit_id>` link plus the API path, with no host;
  - "What changed" (the latest outcome report's first paragraph, or "not recorded");
  - "Verification" (latest evidence status);
  - "Workflow performance" (dispatches, workers, routes, rounds, tokens known/unknown);
  - "Remaining limitations" (open items);
  - "Follow-ups" (one line per Fnnn with its outcome or "open").

**Non-opted-in projects:** none of the code paths above run. There are no sync-store reads or writes, no network calls, and outputs are byte-identical.

## 8. Slices and ownership (disjoint files)

**I1, backend (implementer):**
- New: `tools/audit/pg-wire.mjs`, `migrate.mjs`, `migrations/0001_audit_store.sql`, `service.mjs`, `ingest.mjs`, `queries.mjs`, `credentials.mjs`, `db-config.mjs` (consumes `resolveAuditCentral`, reads password files), `tools/cli/audit.mjs`.
- Edit: `tools/cli/main.mjs` and `lifecycle.mjs` (HANDLERS, ACCEPTS, USAGE, status section calling `syncStatus`), and `tools/cli/errors.mjs` if needed.

**I2, runtime, sync and config (implementer):**
- New: `tools/workflow/audit-sync.mjs`, `tools/workflow/audit-hash.mjs` (`sha256Raw(buf)`, `sha256Utf8Lf(buf) -> hex|null`, `isUtf8(buf)`; shared by both slices, delivered first), `docs/workflow-config/project-config.v3.schema.json`.
- Edit: `plugin-runtime.mjs`, `task-record.mjs`, `audit-report.mjs` (task-root option), `agent-audit.mjs` (binding store directory, if needed), `start-task.mjs` (`task.json` `audit` key), `project-context.mjs`, `config-schema.mjs`, `config-loader.mjs`, `machine-local.mjs` (machine file v2 and `resolveAuditCentral(options) -> { sync_dir, credential_dir, service_url, ca_file, service:{...}, database:{...} }`, each `{value, source}`), `scripts/plugin-package.mjs` (`runtimeFiles` += `audit-sync.mjs`, `audit-hash.mjs`; `assetFiles` += the v3 schema).

**T1, test writer:**
- New: `tests/pg-harness.mjs` (helper, not in the test list), `tests/pg-wire.test.mjs`, `audit-config.test.mjs`, `audit-sync.test.mjs`, `audit-optout.test.mjs`, `audit-schema.test.mjs`, `audit-service.test.mjs`, `audit-e2e.test.mjs`.
- Edit:
  - `package.json`: the test list; `files` += `"tools/audit/*.mjs"`, `"tools/audit/migrations/*.sql"`.
  - `scripts/test-shards.mjs`
  - `.github/workflows/workflow-tools.yml`
  - existing tests only where they enumerate the package, plugin or release file lists.

**Docs drafter (after the code-final snapshot):** the files in section 11.

**Coordinator:** the task audit only.

**Order:**
1. I2 delivers `audit-hash.mjs`, machine file v2, config v3 and the store core.
2. I1 builds pg-wire, migrations and the service against stub config objects.
3. T1 writes the harness, pg-wire and config tests from this plan, then the sync, service and e2e tests.
4. Integration on one snapshot, then review, then docs.

## 9. Verification design

**Harness (`tests/pg-harness.mjs`):**
- Binaries: `KORDRUN_TEST_PG_BIN`, otherwise the highest `/usr/lib/postgresql/*/bin` on Linux or `%PGBIN%` on Windows.
- Cluster: `initdb -D <tmp> -U <super> --auth=scram-sha-256 --pwfile=<tmp> -E UTF8 --locale=C`, then `pg_ctl start -w -o "-p <free port> -c listen_addresses=127.0.0.1 -c unix_socket_directories=''"`.
- Setup: creates migrator and app roles and a `kordrun_test_<hex>` database owned by the migrator. Writes a temp machine file (v2) and runs with `KORDRUN_REQUIRE_OVERRIDES=1`. Stops the cluster and deletes everything in teardown.
- Optional supplied-server mode: `KORDRUN_TEST_PG_ADMIN_FILE`. It is refused unless the database prefix is `kordrun_test_`.
- TLS sub-tests generate a throwaway certificate with `openssl` (required in CI). No key is committed.

**Gate:**
- Locally, a missing server skips with the reason "PostgreSQL server binaries not found (set KORDRUN_TEST_PG_BIN)".
- `KORDRUN_TEST_PG=require` turns any unavailability into a failure. CI sets it, so the real-PostgreSQL files cannot pass by skipping.

**CI changes:**
- Linux job: `env: KORDRUN_TEST_PG: require` plus a "Locate PostgreSQL server binaries" step that exports `KORDRUN_TEST_PG_BIN` from `/usr/lib/postgresql/*/bin` or fails. Timeout 30 to 35 minutes.
- Windows shards: the same step using `$PGBIN` (`initdb.exe`) and the same env.
- Assign `audit-schema`, `audit-service` and `audit-e2e` to the lightest shards with `'estimated'` weights. Keep each shard's estimated wall time at or under 7.5 minutes. The shard timeout stays 15.
- The aggregate is unchanged.
- The `PGBIN` and server-binary presence facts are confirmed by the first CI run. Fallback: an explicit install step, recorded as a decision.

**Test content:**
- `audit-schema`:
  - migrations apply with recorded checksums; a rerun is a no-op; a tampered or unknown migration is refused;
  - the app role gets 42501 on CREATE TABLE, ALTER, DROP, CREATE SCHEMA, UPDATE, DELETE and TRUNCATE;
  - the migrator's UPDATE and DELETE on evidence tables hit trigger P0001;
  - the service refuses to start as the migrator.
- `audit-service`:
  - credentials: issue, auth failure, revoke;
  - every 4xx code in section 5;
  - replay and idempotency conflict;
  - immutable records;
  - cross-project 403 and 404 on every route, and search isolation;
  - retrieval, report, export and search;
  - captured service logs contain none of the token, secret, passwords, DB host:port or user;
  - non-loopback without TLS is refused;
  - an https service round trip with `ca_file`.
- `audit-e2e` (real cluster, real `kordrun audit serve` child process, runtime CLI entry points):
  - Two fixture repositories with v3 opt-in and local bare remotes. A: feature task (start, batch records, dispatch and result, `verify run` with a `node -e` command, outcome, follow-up F001 with its route and records, summary). B: bug task.
  - Synthetic collector events bound by `bind`, one without cache fields.
  - Stop the service. Commands still exit 0 and status shows pending.
  - Restart the service. `runtime sync` with the test hook `KORDRUN_TEST_SYNC_EXIT_AFTER_SEND=1` exits after the response and before the ack. A new process's `runtime sync` reports `replayed`.
  - The saved outbox batch is re-POSTed: `replayed`, row counts unchanged.
  - Export equals local files byte-for-byte (latest revision per path). No duplicate (task, sequence), (document, revision) or `source_key`. Revision count equals distinct contents.
  - Unknown tokens are NULL. `recorded_at`, `event_time` and `ingested_at` are distinct columns.
  - Configured, requested and observed values land in separate columns.
  - A's credential on B is denied.
  - In both repositories:
    - no path under tasks.root except `<task-id>.md`;
    - no task-ID directory;
    - no working-tree file (including ignored files) whose sha256 equals any uploaded revision other than the summary.
  - The export contains no sync-dir path, service host, credential or password text.
- `audit-sync` (fake in-process service, no PostgreSQL):
  - layout and markers;
  - atomic outbox and torn-ack tolerance;
  - backoff and the timeout bound (a blackholed socket returns within about 10 s and exit codes are unchanged);
  - status fields; hydration and its hash refusal; `audit-sync-unavailable`.
- `audit-optout`:
  - an unconfigured fixture and a v2 configured fixture, run with and without `KORDRUN_AUDIT_SYNC_HOME` and a service URL in the machine file;
  - zero requests to a listening fake, the sync dir stays empty;
  - task trees and command stdout are identical after normalizing recorder timestamps and session IDs.
- `audit-config`: v3 schema and loader, v1 and v2 unchanged, machine file v2 keys and refusals, password-file checks.

**Scoped checks (one route per snapshot; the Kordrun repository is unconfigured, so the coordinator runs them manually):**
- Fast: `node --test tests/pg-wire.test.mjs tests/audit-config.test.mjs tests/audit-sync.test.mjs tests/audit-optout.test.mjs`
- Real PostgreSQL (only where server binaries exist): `KORDRUN_TEST_PG=require KORDRUN_TEST_PG_BIN=<dir> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-e2e.test.mjs`
- Regression sample: `node --test tests/config-runtime.test.mjs tests/batch-record.test.mjs tests/machine-local.test.mjs tests/config-v2.test.mjs tests/historical-resume.test.mjs tests/legacy-capture.test.mjs tests/package.test.mjs tests/plugin.test.mjs tests/plugin-install.test.mjs tests/release.test.mjs`
- Then `npm run validate && npm run test:shards`.
- Code-final: `npm run check` once on Windows and once on WSL.
- Hosted: both required checks via `ci wait --timeout-minutes 45`.

## 10. Acceptance criteria

1. The roadmap shows the agreed order (11, 12, 10, 13) as in section 2, with step numbers unchanged and a step 11/12 checklist.
2. `0001_audit_store.sql` creates schema `kordrun_audit` with the section 3 tables, constraints, triggers and grants. `schema_migrations` records the version and the `sha256-utf8-lf-v1` checksum.
3. `kordrun audit migrate` is idempotent. It refuses a changed or unknown applied migration, a database-name mismatch, or a non-owner connection. `--status` changes nothing. Neither prints connection settings.
4. The app role cannot CREATE, ALTER or DROP objects, create schemas, or UPDATE, DELETE or TRUNCATE any table (42501). The evidence triggers block UPDATE and DELETE even for the migrator.
5. The service refuses to start on schema drift, when running with schema-owner or CREATE rights, or on a non-loopback bind without TLS.
6. Credentials: issued only by the migrator admin subcommand to an exclusive 0600 file outside repositories, stored only as a hash, revocable. A revoked or unknown credential gets 401.
7. Batch validation rejects hash mismatches, unsafe paths, oversize items, malformed or mismatched records, and missing evidence, atomically.
8. Replaying a batch (same key and body) returns `replayed` with no new rows. Same key with a different body is 409.
9. Records are immutable per sequence. Other documents gain revisions only on changed content, and earlier revisions stay retrievable by number.
10. Every route enforces the credential's project: 403 for a URL project mismatch, 404 for another project's task, and search never crosses projects.
11. Startup, resume index, records, documents (raw bytes with hashes), report, export (deterministic NDJSON with a trailer hash) and search work against real PostgreSQL.
12. Configured, requested and observed model and effort are stored in separate columns. Unknown token fields are NULL. Recorded, event and ingested times are separate.
13. Service logs contain no credentials, secrets, passwords, DB host, port or user, request bodies or query strings (asserted by a test).
14. pg-wire passes the RFC 7677 vector and the fake-server suite. md5 and cleartext are refused. `require` and `verify-full` TLS work against real PostgreSQL.
15. Config v3 `audit` validates. v1 and v2 resolve unchanged. Machine file v2 `audit_central` validates, with v1 unchanged and the test guard honoured.
16. For an opted-in project, start, record (single and batch), resume, bind, follow-up, override, progress, verify run, report and summary write only under the sync store, with task directories in today's format, and work with the service down. Exit codes and the existing stdout are unchanged apart from the added `audit_sync` field or stderr line.
17. Sync uploads in the order of section 7, resends unacknowledged outbox batches verbatim after a crash or restart, and never duplicates rows (e2e).
18. Automatic sync is bounded (at most about 10 s, backoff respected) and never fails the command. `runtime sync status` and `kordrun status` show pending uploads without network access.
19. `resume` hydrates a task missing locally from the service with hash verification. Otherwise it gives exit 3 `audit-unavailable`. A missing sync dir gives `audit-sync-unavailable` with nothing written.
20. The optional summary is the single file `<tasks.root>/<task-id>.md`, covers follow-ups, links the stable audit ID, renders deterministically, and is excluded from the fingerprint.
21. In both fixture repositories, opted-in runs leave no task directory and no working-tree copy of any uploaded document except the summary (e2e).
22. Non-opted-in projects are byte-for-byte unchanged (`audit-optout`), and the existing test suite passes with only list-enumeration edits.
23. The export contains no machine-local values or secrets. Tests never touch a non-`kordrun_test_` database or the real machine file.
24. Real-PostgreSQL tests run, not skip, in both required checks (`KORDRUN_TEST_PG=require`). Locally they skip with a stated reason.
25. The package stays zero-dependency, `private: true` and free of lifecycle scripts. `files` includes `tools/audit`. The plugin artifact contains the sync modules and the v3 schema, and its import scan passes. The release packs and verifies on both platforms.
26. The docs in section 11 are updated, including the pilot migration command, service start and local capture verification.
27. The collector code, the collectors and existing audit history are unchanged. No machine service is installed or started.
28. One PR against main, with both required checks passing on the final head.

## 11. Documentation

- **New `docs/AUDIT_BACKEND.md`:**
  - architecture and the trust boundary;
  - the schema and roles;
  - the machine file v2 example with placeholders;
  - the pilot migration commands: `kordrun audit migrate --status`, then `kordrun audit migrate`;
  - credential issue and revoke;
  - `kordrun audit serve` and the bind/TLS policy (including the WSL2 note: Windows loopback needs mirrored networking, otherwise TLS on a LAN address);
  - opting a project in;
  - local capture verification: `runtime sync status`, `runtime sync verify`, `runtime sync export`, `kordrun status`;
  - running tests with `KORDRUN_TEST_PG_BIN`;
  - retention: none deleted; backup belongs to step 15;
  - limits.
- Also update:
  - WORKFLOW_PLATFORM_ROADMAP.md
  - README.md status
  - AGENTS.md and CLAUDE.md, kept consistent: the delivered/fixture status lines, and the disposable PostgreSQL clusters allowed in tests (never the owner's server)
  - USER_WORKFLOWS.md: opt-in usage and sync commands
  - AGENT_AUDIT.md: the collector `central_sync` remains "not configured"; runtime telemetry upload
  - WORKFLOW_CONFIG_CONTRACT.md: section 5 machine file v2 and a new section 18 for schema v3
  - CONFIG_LOADER.md
  - CI.md: PostgreSQL steps, env and shards
  - WORKFLOW_AUDIT_RECORDS.md, if it describes storage
  - `plugin/docs/AUDIT.md`, `WORKFLOW.md`, `FOLLOW_UP.md` and the plugin skills: `audit_dir` for opted-in tasks

## 12. Risks

- **Root split in `plugin-runtime.mjs`:** the largest regression risk. Mitigated by the unchanged suite plus `audit-optout`.
- **Hand-written PostgreSQL protocol and SCRAM/TLS:** mitigated by vectors and real servers on both operating systems.
- **Windows runner PostgreSQL** (`PGBIN`, initdb under an admin account through a pg_ctl restricted token): unconfirmed until the first CI run.
- **CI time growth.**
- **Claude permission prompts** when the coordinator writes outside the checkout. Untested until the pilot.
- **Slug conflicts and concurrent writers** across machines: detected, not merged. Documented as a limit.
- **Generated views** are uploaded as revisions only at sync time, so intermediate view states are not kept.
- **PR size.**

## 13. Owner questions (each changes an interface or acceptance criterion)

- **Q1 Opt-in location.** Recommended: a committed `kordrun.config.json` schema v3 `audit.storage: "central"`. Machine-local holds only the store, service and credential settings. The alternative is a machine-local opt-in keyed by `project.id`, which would split audits across machines.
- **Q2 Credential issuance.** Recommended: `kordrun audit credential issue|revoke|list` as admin subcommands of the migration tool, run as `kordrun_migrator`, with read-only credentials for the app role. The alternative is an admin API on the service, which needs a second secret and gives the app role write access to credentials.
- **Q3 Local real-PostgreSQL runs.** Recommended: install the PostgreSQL server package in WSL (`sudo apt install postgresql-18`; optionally `sudo systemctl disable --now postgresql`). The harness uses its own temporary cluster, never the system one, and never your server. Without this, local runs skip and the real-PostgreSQL evidence comes only from hosted CI.
- **Q4 Telemetry upload.** Recommended: runtime sync uploads per-task request rows read (read-only) from the existing collector store, with the collector unchanged. The alternative is to defer telemetry to the pilot or import, which drops it from this task's acceptance.
- **Q5 Summary path.** Recommended: `<tasks.root>/<task-id>.md`, covered by the existing fingerprint exclusion. The alternative is a configurable directory, which needs another v3 field and its own exclusion.

## 14. Uncertainties for the implementers to confirm first

- `bindTask` and `readBindings` signatures and store-directory handling (`agent-audit.mjs`).
- Whether any reader rejects unknown `task.json` keys (`start-task.mjs`, `historical-resume`).
- `audit-report.mjs` `main` and `exportReport` root assumptions.
- Which existing tests enumerate the package, plugin or release lists.
- The exact dispatch `profile` field names for the model/effort column mapping.
- Whether `verify run` writes anything into the repository scratch for a tree task.

Relevant paths:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\prompts\001.md
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\machine-local.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\test-shards.mjs
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml
- c:\Users\mmiha\Programming\kordrun\package.json
