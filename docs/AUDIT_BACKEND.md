# Central audit backend (roadmap steps 11 and 12)

Status: implemented for **new records** of projects that opt in. It is fixture-tested and tested against real
PostgreSQL locally (the four real-PostgreSQL test files passed against a throwaway PostgreSQL 18 cluster on WSL2);
hosted CI results are reported in the pull request. There is **no live acceptance**: nothing has been run against the
`kordrun` database or the owner's server, no live Claude slash command has written under the sync store, and the pilot
(roadmap step 10) and the import of existing history (step 13) are not delivered. Repository task audits remain the
default and are unchanged for projects that do not opt in.

## What it does

An opted-in project keeps its detailed task audit (prompts, plans, decisions, agent handoffs, evidence, records,
outcomes) in a machine-local **sync store** outside the checkout. A bounded, never-blocking synchronization uploads it
to a small private **audit service**, which writes it into PostgreSQL as append-only evidence. The checkout holds at most
one optional summary file per task. An unavailable service never fails a command: records stay in the store and upload
later.

## Architecture and trust boundary

**Review access (issue #23).** [Audit review](AUDIT_REVIEW.md) covers the separate review client and
the second migration. The rollout notes above describe the original implementation. The
[current roadmap](WORKFLOW_PLATFORM_ROADMAP.md#next-week-implementation-pipeline) tracks the later import and remaining work.

- `service/` is a **separate private package** (`service/package.json`, `private: true`, no lifecycle scripts) with `pg`
  pinned exactly and a lockfile. Install it with `npm ci --ignore-scripts --prefix service`. It is **not part of the root
  package, the release tarball or the plugin artifact**, which have no dependencies and contain no `service/` path or
  `pg` import. Only `service/lib/db.mjs` imports `pg`; the test harness loads it by a computed path.
- The service imports only two dependency-free root modules, and their imports: `tools/workflow/audit-hash.mjs` (hashes,
  path rules) and `tools/workflow/audit-central-config.mjs` (settings; it imports `machine-local.mjs` and
  `config-json.mjs`).
- Local clients (the runtime) never hold database credentials. They hold a per-project **API credential** and send
  authenticated batches over HTTP(S). The service holds the database passwords.
- `pg` falls back to `PG*` environment variables and to a pgpass file. The service binary, the pool factory and the test
  harness therefore remove every `/^PG/i` variable first and always supply an explicit password.
- Logs and command output never contain the database host, port, user, name, passwords, password-file or
  credential-file paths, or credential secrets. Errors are mapped to codes.

The collector (`machine-local.mjs`, `agent-audit.mjs` and the other collector app files) and the v1 `machine.json` are
**unchanged**; `tests/audit-invariants.test.mjs` asserts the collector identity against main commit `77db725`. The
central settings live in a separate file (below).

## Database: schema and roles

- Migration `service/migrations/0001_audit_store.sql` is a template with `{{schema}}` and `{{app_role}}` substituted as
  quoted identifiers. Its checksum (`sha256-utf8-lf-v1`) covers the template. It requires PostgreSQL 13 or later. The
  default schema is `kordrun_audit`.
- Tables: `schema_migrations`, `projects`, `api_credentials`, `api_credential_revocations`, `machines`,
  `ingestion_batches`, `tasks`, `follow_ups`, `sessions`, `workers`, `documents`, `document_revisions`, `records`,
  `dispatches` and `requests`.
- The **migrator** role owns every object. The **app** role gets `USAGE` on the schema, `SELECT` only on
  `schema_migrations`, `projects`, `api_credentials` and `api_credential_revocations`, and `SELECT` and `INSERT` on the
  other eleven tables. It has no UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER or CREATE.
- Triggers make every data table append-only (UPDATE, DELETE and TRUNCATE raise `P0001`), **for the migrator too**.
  `schema_migrations`, which only the migrator writes, has no such trigger.
  Corrections are new rows or revisions.
- Migration `0001` was edited in place before release (it dropped the unique slug per project and the slug-conflict
  rule). A throwaway database or schema migrated with the earlier template must be recreated; `migrate` reports
  `migration-changed` for it. The pilot database was never migrated.
- Migration `0002_audit_review.sql` preserves previous credentials with scope `sync`, adds `audit:read`
  and indexes recorded deliveries. Use the same migration procedure before starting the updated service.
- The migration lock key is derived from the schema name, so migrations into different schemas do not block each other.
- `migrate --status` is read-only and prints `role_checks`, each `pass` or `fail` with a label only:
  `server-version`, `connection-encrypted`, `migrator-create-database`, `app-role-exists`, `app-not-superuser`,
  `app-can-connect`, `app-no-create-database`, `app-no-create-schema`, `app-not-member-of-migrator`,
  `app-no-create-public`.
- **PostgreSQL 13 and 14:** `PUBLIC` has `CREATE` on schema `public` by default, which fails `app-no-create-public`.
  As the owner of schema `public`, in the target database (the development database, and later the pilot database), run:

      REVOKE CREATE ON SCHEMA public FROM PUBLIC;

- `serve` refuses to start (exit 3) with `tls-incomplete`, `tls-required`, `tls-files-unreadable`,
  `role-too-privileged` (a superuser app role, CREATE or ownership in the audit schema, or CREATE on the database),
  `schema-not-migrated` or `schema-drift` (its details list `migration-changed`, `migration-gap`, `migration-unknown`
  and pending versions). It warns `app-role-create-public` when the app role can create in schema `public`.

## Central settings file: `audit-central.json`

Separate from `machine.json` (which is unchanged). Contract:
[WORKFLOW_CONFIG_CONTRACT.md section 19](WORKFLOW_CONFIG_CONTRACT.md#19-central-audit-settings-audit-centraljson).

- Location: `KORDRUN_AUDIT_CENTRAL_FILE` (absolute) if set, otherwise `%APPDATA%\Kordrun\audit-central.json` on Windows or
  `$XDG_CONFIG_HOME/kordrun/audit-central.json` (default `~/.config/kordrun/`). Under the isolated-trial guard
  (`KORDRUN_REQUIRE_OVERRIDES` or `DAYFLOW_REQUIRE_OVERRIDES`) the default location is ignored.
- It must be strict JSON, at most 64 KiB, a regular file (not a link) **outside every Git repository**. Unknown keys and
  `null` are errors (`ERR_KORDRUN_AUDIT_CENTRAL_INVALID`, naming keys and labels, never values). An absent file is not an
  error. Keep it readable by its owner only.
- Password files: an absolute path to a regular file (not a link), at most 4 KiB, outside every Git repository, UTF-8,
  mode 0600 on POSIX (group or other bits are refused). The secret is the file content without one trailing newline and
  must not be empty. Never put a password in the settings file.

Template with placeholders (replace every `<...>`):

      {
        "schema_version": 1,
        "sync_dir": "<absolute directory>",
        "credential_dir": "<absolute directory>",
        "service_url": "<https URL of the audit service>",
        "ca_file": "<absolute path, only for a private CA>",
        "service":  { "listen_host": "<listen address>", "listen_port": <port>,
                      "tls_cert_file": "<absolute path>", "tls_key_file": "<absolute path>" },
        "database": { "host": "<db-host>", "port": <db-port>, "name": "<database>", "schema": "kordrun_audit",
                      "sslmode": "verify-full", "ca_file": "<absolute path, private CA only>",
                      "app_user": "<app role>", "app_password_file": "<absolute path>",
                      "migrator_user": "<migrator role>", "migrator_password_file": "<absolute path>" }
      }

Every key except `schema_version` is optional. `sslmode` is `verify-full` (default), `require` or `disable`; `disable` with a
non-loopback database host starts but warns `database-connection-unencrypted`. `sync_dir` precedence is
`KORDRUN_AUDIT_SYNC_HOME`, then the file, then `%LOCALAPPDATA%\Kordrun\audit-sync` or `$XDG_DATA_HOME/kordrun/audit-sync`.
`credential_dir` is the file value, then `%APPDATA%\Kordrun\credentials` or `$XDG_CONFIG_HOME/kordrun/credentials`.
`service_url` may be `http://` only for a loopback host (an IPv4 127/8 literal, `localhost` or `::1`); any other host
needs `https://`.

## Development database (owner setup)

Real-PostgreSQL tests can run against a development database named `kordrun_dev`, never the pilot database `kordrun`.

1. Create the migrator and app roles and `kordrun_dev`. The migrator needs `CREATE` on the database (it creates and drops
   per-file `kordrun_test_<hex>` schemas): `GRANT CREATE ON DATABASE kordrun_dev TO <migrator role>;` The app role needs
   `CONNECT`.
2. On PostgreSQL 13 or 14 run the `public` schema `REVOKE` above in `kordrun_dev`.
3. Write a development settings file separate from the real one, for example
   `%APPDATA%\Kordrun\audit-central.kordrun-dev.json` (WSL: `~/.config/kordrun/audit-central.kordrun-dev.json`), holding
   only `schema_version` and a `database` section (`host`, `port`, `name` `kordrun_dev`, `sslmode`, `ca_file` for a private
   CA, both users and both password files at mode 0600, outside any repository).
4. Run `npm ci --ignore-scripts --prefix service` once per host.

The harness refuses the name `kordrun` before connecting, asserts `current_database()` after connecting, and checks
preconditions (including that the app role cannot CREATE in schema `public`) with messages naming the fix. Tests may use
disposable clusters or per-run schemas in the development database; never point them at `kordrun`.

## Running the tests

- Without PostgreSQL: `node --test tests/audit-service-unit.test.mjs tests/audit-config.test.mjs tests/audit-invariants.test.mjs tests/audit-sync.test.mjs tests/audit-optout.test.mjs`.
- Real-PostgreSQL files: `tests/audit-schema.test.mjs`, `tests/audit-service.test.mjs`, `tests/audit-e2e-feature.test.mjs`,
  `tests/audit-e2e-bug.test.mjs`. They skip with a reason when no server is available, and **fail** under
  `KORDRUN_TEST_PG=require`.
- **Supplied mode:** `KORDRUN_TEST_PG_CENTRAL_FILE=<absolute dev file>` selects your server. Each test file creates and always
  drops its own `kordrun_test_<hex>` schema; nothing else in the database is touched.

      KORDRUN_TEST_PG=require KORDRUN_TEST_PG_CENTRAL_FILE=<dev file> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-e2e-feature.test.mjs tests/audit-e2e-bug.test.mjs

- **Cluster mode** (no supplied file): the harness creates a throwaway cluster from server binaries found through
  `KORDRUN_TEST_PG_BIN`, then `PGBIN`, then (non-Windows) the highest `/usr/lib/postgresql/<version>/bin` (needs
  `initdb`). It uses scram authentication, a loopback address and no Unix socket, and deletes the cluster afterwards.
- WSL without sudo: extract the server packages into user space instead of installing them. For example
  `apt-get download postgresql-18 liburing2`, `dpkg -x` each into a temporary root, then set `LD_LIBRARY_PATH` to
  `<root>/usr/lib/x86_64-linux-gnu` and `KORDRUN_TEST_PG_BIN` to `<root>/usr/lib/postgresql/18/bin`. The coordinator's
  record is in the [archived PostgreSQL setup evidence](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-10-postgres-audit-backend/evidence/001-local-postgres-setup.md).
  The temporary root is lost when `/tmp` is cleared.
- Hosted CI runs the four real-PostgreSQL files in cluster mode with `KORDRUN_TEST_PG=require` ([CI.md](CI.md)); its
  results are reported in the pull request.

## Service commands (`node service/bin/kordrun-audit.mjs`)

Exit codes: 0 ok, 1 refused or failed, 2 usage, 3 precondition (settings, schema drift, roles). stdout is one JSON
document; stderr carries JSON-line logs. `--schema <name>` is accepted by every command.

- `migrate --status` is read-only. `migrate` applies pending migrations as the migrator role and verifies checksums.
- `credential issue --project <key> --label <text> --out <absolute file> [--repository <owner/name>] [--scope sync|audit:read]` creates the project
  row if needed and a credential. The token (`kordrun-ak1.<key id>.<secret>`) is written only to the `--out` file: created
  exclusively, mode 0600, outside every Git repository, never overwritten, and never printed. Only a hash of the secret is
  stored. This format is for the default sync scope. The reviewer has a distinct file kind, token prefix and
  hash domain, and may only GET the dedicated `review/{operation}` routes within its project.
  If the file cannot be written after the credential was committed, the command revokes the credential (reason
  `out-write-failed`), exits 1 and reports only the key ID. `credential revoke --key-id <id> --reason <text>` appends a
  revocation. `credential list --project <key>` shows key IDs, labels and dates.
- The runtime reads its credential from `<credential_dir>/<project id>.json` (a JSON document of kind
  `kordrun-audit-credential`), under the password-file rules. Put or copy the issued file there with mode 0600.
- `serve [--listen-host <h>] [--listen-port <n>]` runs in the foreground as the app role and prints one `listening` line.
  Routes: `GET /v1/health` and, under `/v1/projects/{project}/`, `tasks` (GET, POST), `batches` (POST),
  `tasks/{audit_id}` (resume index), `.../records`, `.../documents`, `.../documents/{path}`, `.../report`,
  `.../export` and `.../request-keys` (the task's stored request keys in byte order, paged with
  `?after=<key>&limit=<1..10000>`, answering `source_keys` and `next_after`). A credential works for its own project only (403 for another project, 404 for another project's task).
- **Bind and TLS policy:** a loopback listen address may run without TLS. A non-loopback address requires both
  `tls_cert_file` and `tls_key_file` (`tls-required`); one without the other is `tls-incomplete`. Clients use
  `service_url` and, for a private CA, `ca_file`. WSL2 networking (guidance, **untested**): a service bound to a loopback
  address inside a distribution is reachable from that distribution. Reaching it from Windows or another host depends
  on the WSL2 networking mode, and a non-loopback address needs TLS.

## Opt a project in

In the project's committed `kordrun.config.json` use `"schema_version": 3` and add

      "audit": { "storage": "central", "summary": true }

`storage` is `repository` (default) or `central`; `summary` (default false) enables the single repository summary
`<tasks.root>/<task-id>.md`. Version 1 and 2 files are unchanged. The machine also needs a valid `audit-central.json`
with `service_url` and a credential file for the project for upload; capture and local work do not depend on the service.

For an opted-in task the runtime keeps task files, locks, bindings and scratch under
`<sync_dir>/projects/<project id>/` and creates no `.kordrun/` or task folder in the checkout. Commands keep working with
the service down. Automatic sync is bounded (about 2 s to connect and 10 s in total) and never fails the command; an
explicit `runtime sync` allows about 5 s and 120 s. The legacy `start-task` CLI refuses an opted-in project
(precondition `audit-central-unsupported`, exit 3); use the plugin runtime.

## Verify local capture and upload

- `runtime sync <task-dir>` uploads one task now; `runtime sync --all` all tasks of the project.
- `runtime sync status` (no network) lists, per task, pending documents and requests, outbox batches, blocked files, the
  last success, the last error code and any rejection.
- `runtime sync verify <task-dir>` compares local document hashes with the service's index, and the request keys this
  machine observed for the task with the keys the service stores (`GET .../request-keys`). Exit 0 complete; 1 incomplete
  (a document missing or different, a request key missing, or anything pending, rejected or blocked); 3 service
  unavailable (including a service without the request-keys route, reason `request-keys-unsupported`). Besides `missing`, `mismatched` and `blocked`, its output has `requests` (`local`, `stored`, `missing`
  counts), `pending` (counts of `documents`, `revisions`, `requests`, `outbox`, `rejected`, `blocked`) and
  `capture_coverage`, a fixed note: verify compares only events this machine observed; it does not prove that Claude
  emitted, or the collector received, every event.
- `runtime summary <task-dir> [--write]` renders (or writes) the one-file summary. Records are authoritative.
- `kordrun status` prints an `audit sync:` line (store present or not yet created, service configured or not), with pending
  counts and the last upload, only when a central settings file or a store layout exists; otherwise its output is unchanged.

Behavior to know:

- **Revision journal.** Every revision of a task file the runtime writes is kept locally, fsynced, in
  `<sync_dir>/projects/<project id>/sync/<task id>/journal/` before any upload or backoff, so revisions saved during an
  outage are not lost. Files that agents write directly are journaled at the start of each sync when their bytes differ
  from the latest journaled or acknowledged revision; a record's cited evidence file is journaled before the record.
  A batch is the longest prefix of the open journal entries in journal order, ending at the first path already in the
  batch or at a size limit, so a later entry never overtakes an earlier one and each batch holds at most one revision
  per path (a later revision of the same path goes in a later batch). The service appends each as a revision, so an
  A to B to A change creates three. A journal entry is removed after its acknowledgement is recorded. A document is
  pending while a journaled revision is unacknowledged or its current bytes are neither journaled nor acknowledged.
  - **Growth:** the journal keeps one full copy of every revision until it is acknowledged, so it grows during a long
    outage. Leftover temporary files in the journal are removed by the scan.
  - **Journal lock:** writing an entry takes a short per-task lock, `sync/<task id>/journal.lock`. A lock whose owner is
    proven dead in the same process space is taken over, and so is any lock older than 30 s, whatever process or boot
    left it. Every wait on the lock gives up after about 5 s and the write is skipped. A sync scan stops at the first busy
    lock and the sync reports `journal_busy: true`; if nothing else is left to send it reports `status: pending` with
    `reason: journal-busy`. The next scan journals the file.
  - **Set-aside entries:** only a journal entry that fails to parse or fails the consistency check is moved to
    `sync/<task id>/set-aside/`; the file's current bytes are journaled again by the next scan, and the count appears as
    `journal_set_aside` in the status, sync and verify output. A temporary read error leaves the entry in place; if it is
    first in line, the sync reports `status: pending` with `reason: journal-read-failed` and retries later.
- **Request identity.** A request's key is derived from its `request_id`, otherwise its `client_request_id`, otherwise
  the whole event (a distinct observation). The same request seen again with a different collector event ID or
  recording time therefore keeps one row, and its tokens are counted once. The service refuses a request that carries
  `request_id` or `client_request_id` but whose key does not match, with HTTP 422 `request-key-mismatch`. Requests
  (telemetry rows from bound sessions) are pending until acknowledged.
- Each upload is a batch (at most 200 documents, 5000 requests, and a body of about 24 MiB) written to an outbox first and
  resent verbatim after a crash; the service replays the stored result.
- **Rejection of content (409 or 422).** The refused batch, with its revision bytes, moves to
  `sync/<task id>/rejected/` and its journal entries are released. Automatic sync pauses for that task (it does not
  upload), but it keeps scanning: the refused path and hash pairs count as already known, so the bad bytes are not
  journaled again, while files that agents write directly still are. Repair the file, then run `runtime sync <task-dir>`
  explicitly: the pause is cleared and the scan runs without those pairs, so a repaired file is journaled and uploaded in
  a fresh batch, while an unchanged bad file is sent again and refused again.
- **Other permanent refusals (for example 401, 403, 404, 405 or 413).** The batch stays in the outbox with its journal
  entries, and automatic sync pauses with the error code. Status and sync output show `rejected` with
  `retained: true`, and `sync verify` stays incomplete. After the cause is fixed (for example the credential), an
  explicit `runtime sync <task-dir>` sends the same batch again.
- **Evidence files changed after they were recorded** but before their first upload are rejected permanently (HTTP 422).
  Recover as above; do not edit recorded evidence.
- Tasks are identified by audit ID. Slugs may repeat across tasks of a project (the runtime keeps one store folder per
  task ID); an audit ID registered with a different slug or workflow is refused with 409 `audit-id-conflict`.
- A task's identity (audit ID, slug, workflow, branch, tasks root, creation time) comes from the `task` header of the
  batch. The `task_json` column is filled from the batch's `task.json` document, parsed as a JSON object, only when the
  task row is created; it stays empty if that document is absent, not valid JSON or not an object, and a later batch
  never changes it.
- **Blocked oversize files:** a file over 2 MiB is never uploaded. It is listed as blocked in `sync status` and makes
  `sync verify` exit 1.
- The generated views `status.md` and `agents/execution.md` are captured only as they were at sync time. Records are
  authoritative; intermediate view states are not part of "complete retrieval".
- Review supports exact lookup by audit ID, task ID, slug, repository, PR or delivery commit.
  General search and cross-task comparisons are separate work.
- **No cross-machine resume until step 13.** A task that is not in the local store cannot be resumed; the runtime stops
  with `audit-task-not-local` and does not download it.

## Retention, backup and deployment (not delivered)

Hosting, production TLS certificates, backups with restore tests, retention, monitoring and upgrade procedures are
roadmap step 15. The service runs in the foreground only; no machine service is installed. The database's operator must
back it up. The sync store holds the only copy of un-uploaded records on a machine; do not delete it while
`sync status` shows pending items.

## Pilot migration sequence (owner action, not yet run)

1. In a checkout at the merged `main` commit: `npm ci --ignore-scripts --prefix service`
2. Create `%APPDATA%\Kordrun\audit-central.json` (POSIX `$XDG_CONFIG_HOME/kordrun/audit-central.json`) with
   `schema_version` 1 and a `database` section holding `"name": "kordrun"`, the two users and the absolute password file
   paths. Keep it readable by its owner only and outside every repository. Leave `machine.json` unchanged.
3. `node service/bin/kordrun-audit.mjs migrate --status`. Every `role_checks` entry must pass; apply the documented
   `REVOKE` if `app-no-create-public` fails.
4. `node service/bin/kordrun-audit.mjs migrate`
5. `node service/bin/kordrun-audit.mjs migrate --status` (nothing pending)
