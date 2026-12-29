# Central audit backend (roadmap steps 11 and 12)

Status: implemented for **new records** of projects that opt in. It is fixture-tested and tested against real
PostgreSQL locally (the four real-PostgreSQL test files passed against a throwaway PostgreSQL 18 cluster on WSL2);
hosted CI results are reported in the pull request. There is **no live acceptance**: nothing has been run against the
`kordrun` database or the owner's server, no live Claude slash command has written under the sync store, and the pilot
(roadmap step 10) and the import of existing history (step 13) are not delivered. Repository task audits remain the
default and are unchanged for projects that do not opt in.

Sync resilience (bug 2026-12-16, Refs #26) adds crash-safe sync locks, per-run deadlines and failure categories for
`runtime sync`, a Windows sync launcher with incident notifications, and a WSL restart drop-in. The repository changes
are fixture-tested only (hosted CI results are reported in the pull request), with no live Dayflow or Claude
acceptance. **Reboot resilience is not demonstrated.** See [Service startup and recovery](#service-startup-and-recovery),
[Lock ownership and stale-lock recovery](#lock-ownership-and-stale-lock-recovery),
[Sync results, status and failure categories](#sync-results-status-and-failure-categories),
[Scheduled sync and monitoring](#scheduled-sync-and-monitoring), [Safe manual recovery](#safe-manual-recovery) and
[Reboot acceptance procedure](#reboot-acceptance-procedure).

Project-scoped full-text and literal search (roadmap step 14, search only) adds migration 0003, an in-service indexer,
the `search-index` operator commands and the `review/search` operation. It is fixture-tested and tested against real
PostgreSQL locally (C-locale and Windows en-US UTF-8 clusters; the development database was not exercised), and it is
**not deployed**. No live Dayflow or Claude acceptance
has been done, and nothing has been run against a real service or the `kordrun` database. Benchmark results are
reported in the task audit and the pull request, not here. See [Search index](#search-index).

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

- The [verified server archive](RELEASE.md#prepare-the-server) supplies the service and its
  shared modules. Use its extracted root for the relative commands in this guide.
  Keep operator secrets and API settings outside that tree.
- `service/` is a **separate private package** (`service/package.json`, `private: true`, no lifecycle scripts) with `pg`
  pinned exactly and a lockfile. Install it with `npm ci --ignore-scripts --prefix service`. It is **not part of the root
  package, the release tarball or the plugin artifact**, which have no dependencies and contain no `service/` path or
  `pg` import. Only `service/lib/db.mjs` imports `pg`; the test harness loads it by a computed path.
- The [owner dashboard](DASHBOARD.md) has its own process and read-only login. It uses
  `tools/cli/monitor-core.mjs` and `tools/cli/monitor-usage.mjs` without the Windows adapter.
  The ingestion API imports only two dependency-free root modules, and their imports: `tools/workflow/audit-hash.mjs` (hashes,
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
- Migration `0003_audit_search.sql` adds the derived search tables and the `kordrun_search` text-search configuration. It
  changes no evidence table, trigger or grant. Unlike the evidence tables, the search tables are **not append-only**
  (see [Search index](#search-index)). The new tables start empty, so the migration is instant on a populated database.
- Migration `0004_claude_usage.sql` adds a read-only projection of Claude request history for
  [task usage](DASHBOARD.md#claude-usage). See [upgrade and rollback](#claude-usage-upgrade-and-rollback).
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

- Without PostgreSQL: `node --test tests/audit-service-unit.test.mjs tests/audit-search-unit.test.mjs tests/audit-config.test.mjs tests/audit-invariants.test.mjs tests/audit-sync.test.mjs tests/owner-lock.test.mjs tests/sync-launcher.test.mjs tests/audit-optout.test.mjs`.
- Real-PostgreSQL files: `tests/audit-schema.test.mjs`, `tests/audit-service.test.mjs`, `tests/audit-search.test.mjs`,
  `tests/audit-e2e-feature.test.mjs`, `tests/audit-e2e-bug.test.mjs`. They skip with a reason when no server is available, and **fail** under
  `KORDRUN_TEST_PG=require`.
- [Dashboard tests](DASHBOARD.md#reproduce-the-synthetic-checks) always use a throwaway cluster.
  They ignore supplied database settings because they create a dedicated test login.
- **Supplied mode:** `KORDRUN_TEST_PG_CENTRAL_FILE=<absolute dev file>` selects your server. Each test file creates and always
  drops its own `kordrun_test_<hex>` schema; nothing else in the database is touched.

      KORDRUN_TEST_PG=require KORDRUN_TEST_PG_CENTRAL_FILE=<dev file> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-search.test.mjs tests/audit-e2e-feature.test.mjs tests/audit-e2e-bug.test.mjs

- **Cluster mode** (no supplied file): the harness creates a throwaway cluster from server binaries found through
  `KORDRUN_TEST_PG_BIN`, then `PGBIN`, then (non-Windows) the highest `/usr/lib/postgresql/<version>/bin` (needs
  `initdb`). It uses scram authentication, a loopback address and no Unix socket, and deletes the cluster afterwards.
- WSL without sudo: extract the server packages into user space instead of installing them. For example
  `apt-get download postgresql-18 liburing2`, `dpkg -x` each into a temporary root, then set `LD_LIBRARY_PATH` to
  `<root>/usr/lib/x86_64-linux-gnu` and `KORDRUN_TEST_PG_BIN` to `<root>/usr/lib/postgresql/18/bin`. The coordinator's
  record is in the [archived PostgreSQL setup evidence](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-10-postgres-audit-backend/evidence/001-local-postgres-setup.md).
  The temporary root is lost when `/tmp` is cleared.
- **Cluster locale:** `KORDRUN_TEST_PG_LOCALE` is optional and is read only by `tests/pg-harness.mjs` in cluster mode,
  where it is passed to `initdb` as `--locale` (the encoding is always UTF8). The default is `C`. The value must be a
  plain locale name (a letter, then letters, digits, `_`, `.`, `@` or `-`, at most 64 characters); anything else makes the
  harness throw. Use it to check locale independence, for example `en-US` on Windows or `en_US.UTF-8` on Linux. Supplied
  mode uses your server's own locale and ignores it.
- Hosted CI runs the five real-PostgreSQL files in cluster mode with `KORDRUN_TEST_PG=require` ([CI.md](CI.md)); its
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
- `credential enable-review --project <key> --service-url <url> --out <absolute file>` is an explicit,
  one-time operator action for an existing project. It checks the bundled migration history and installs the optional
  `service/lib/review-access-v1.sql` objects in the same transaction as the manager verifier. These optional
  objects are outside the numbered migration history. Include them in backups. Deploy the SQL file with the service.
  The app has no direct rights on the two management tables and retains read-only access to the credential tables.
  Only the app gets the explicit EXECUTE grant on the schema owner's function. Its search path is fixed and its
  table references are schema-qualified. Keep database connections private and disable bind-parameter logging
  because the proof passed to the function is sensitive. Never supply migrator settings to the running server.
- `POST /v1/projects/{project}/review-access` requires a project manager bearer. It accepts a JSON action
  (`list`, `grant` with client, key_id and secret_sha256, or `revoke` with client and key_id), at most 2 KiB.
  The function verifies the proof, serializes changes on the project manager row and writes only managed
  `audit:read` grants or their revocations. It has no project creation, upload or export operation.
  `credential disable-review --project <key>` removes the manager verifier. Review keys continue working until
  revoked. See [operator setup and recovery](AUDIT_REVIEW.md#manage-review-access-from-windows).
- The runtime reads its credential from `<credential_dir>/<project id>.json` (a JSON document of kind
  `kordrun-audit-credential`), under the password-file rules. Put or copy the issued file there with mode 0600.
- `serve [--listen-host <h>] [--listen-port <n>] [--search-indexer on|off] [--search-prepare-timeout-seconds <1..600>]`
  runs in the foreground as the app role and prints one `listening` line. The indexer is `on` by default
  ([Search index](#search-index)).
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
the service down. Automatic sync is bounded (about 2 s to connect and 10 s in total) and never fails the command. An
explicit `runtime sync` connects within 5 s and allows 60 s per request, with a per-task budget of 120 s that is checked
before scanning, before building a batch and before sending one (it never cuts a request in flight).
`--deadline-seconds N` replaces the per-task budget with one overall deadline. The legacy `start-task` CLI refuses an opted-in project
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
  - **Journal lock:** writing an entry takes a short per-task owner lock, `sync/<task id>/journal.lock`.
    A sync scan checks up to 32 documents per acquisition and releases the lock between documents
    once 25 ms have elapsed. A slow document can take longer. A record and its cited evidence stay
    together, with evidence checked first. Runtime writes still lock each revision separately.
    The lock is never
    taken over because of its age: only a lock whose owner is proven dead, or an invalid lock unchanged for 5 s, is
    recovered ([Lock ownership](#lock-ownership-and-stale-lock-recovery)). A wait for a live owner gives up after about
    5 s (plus up to 5 s while another process is recovering the lock) and the write is skipped. A process waits for a
    given live owner at most once: after that owner (the same lock file and token) has outlasted one whole wait, later
    writes of the same process report it busy at once for as long as it holds the lock; a new owner is waited for
    normally. Writes by the runtime never run the slow process-table lookup (row 8 there): the first time a process
    meets such an owner it polls for release for the whole wait (about 5 s) and then reports `unverified`
    (`lookup-deferred`); later writes of the same process report it at once while that owner holds the lock. A sync scan
    stops at the first busy lock and reports `journal_busy: true` with the lock report; if nothing else is left to send
    it reports `status: pending` with `reason: journal-busy` (category `journal-busy`). The next scan journals the file.
    Leftover `*.tmp` files in the journal folder are removed by the scan while it holds `journal.lock`, so a writer's
    live temporary file is never swept; the temporary files of the outbox and of `state.json` are removed under
    `sync.lock`.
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
- Review supports exact lookup by audit ID, task ID, slug, repository, PR or delivery commit, and project-scoped
  [search](#search-index). Cross-task comparisons and reports are separate work.
- **No cross-machine resume until step 13.** A task that is not in the local store cannot be resumed; the runtime stops
  with `audit-task-not-local` and does not download it.

## Service startup and recovery

Status: the drop-in and the launcher are fixture-tested only. In the maintainer's WSL deployment, linger and the restart
drop-in were applied and checked in place (the running service, collector and timers were not restarted). The sync
launcher, its health check and notifications are **not deployed**; they are deployed after merge, pinned, as described
under [Scheduled sync and monitoring](#scheduled-sync-and-monitoring). **Reboot resilience is not demonstrated:** no
restart or WSL shutdown was performed, and the [reboot acceptance procedure](#reboot-acceptance-procedure) is pending.

**Who does what.** The repository does not ship the API's unit file; the owner creates it. In the supported layout:

| Part | Where | Responsibility |
|---|---|---|
| Audit API, collector, timers | systemd **user** units in a WSL2 distribution | Run the service; `Restart=always` with the drop-in below |
| Linger | system setting for `<user>` in the distribution | logind starts the user manager `user@<uid>` at distribution boot without a login session, so the user units start without a terminal |
| WSL keepalive | a Windows scheduled task (any task that keeps a session open) | WSL shuts a distribution down when it is idle, and linger does not prevent that; the keepalive does |
| Sync launcher | a Windows scheduled task (after deployment) | Probe the service, run `runtime sync --all`, diagnose the unit read-only, start it without root when allowed, notify |
| Reaching the API | loopback inside the distribution | From Windows this depends on the WSL2 networking mode (see the guidance under Bind and TLS policy) |

**Linger** is a one-time root step: `wsl -d <distro> -u root --exec loginctl --no-pager enable-linger <user>`.
- Checks: `loginctl --no-pager show-user <uid> -p Linger` prints `yes`, and the user manager, the API and the collector
  keep their `MainPID` and start timestamps (enabling linger must not restart them).
- **Rollback is asymmetric.** `disable-linger` is safe only while a login session of `<user>` is registered
  (`loginctl --no-pager list-sessions`). WSL registers a user's session at most once per distribution boot, and an
  interactive shell does not always register one. With no registered session, do not run `disable-linger` and do not
  delete the linger file: logind still tracks the user and stops the user manager (and with it the API, the collector and
  the timers) at its next cleanup. Either postpone the rollback to a boot that has a session, or, with the owner's
  explicit approval to stop those services, run `disable-linger`, wait for `user@<uid>.service` to become `inactive`,
  start it again as root and check API health, the collector and the timers.

**Restart drop-in** (`service/deploy/systemd/kordrun-audit.service.d/10-resilience.conf`, systemd 254 or later):

    [Unit]
    StartLimitIntervalSec=0
    [Service]
    Restart=always
    RestartSec=5s
    RestartSteps=8
    RestartMaxDelaySec=5min

- Reading: `StartLimitIntervalSec=0` removes the start-count limit. Retries are bounded in rate (5 s growing in 8 steps to
  5 min), not in count, so the unit never parks in `failed`. There is no `After=` or `Wants=` on PostgreSQL: the
  database is remote, a user unit cannot order against system units, and the API exits with `db-unavailable` and is
  restarted with that backoff.
- `NRestarts` does not decay. After a long crash loop restarts wait 5 min until a manual start or
  `systemctl --user reset-failed kordrun-audit.service`. The launcher treats `SubState=auto-restart` as "restarting"
  (`unit-activating`, or `crash-looping` when `NRestarts` rose since the previous run) and never starts the unit then.
- Install (as the distribution user, no root; `U` below means `wsl -d <distro> --exec /usr/bin/env
  XDG_RUNTIME_DIR=/run/user/<uid> SYSTEMD_PAGER=cat`):
  1. Stop and investigate if `U systemctl --user show -p Id,NeedDaemonReload '*'` lists a unit with
     `NeedDaemonReload=yes` (a reload would apply that unit's pending changes too).
  2. `install -D -m 0644 -- <repository file as seen from WSL> ~/.config/systemd/user/kordrun-audit.service.d/10-resilience.conf`
     then compare `sha256sum` of the installed file with the repository file; stop and remove it if they differ.
  3. `U systemctl --user daemon-reload`, then `U systemctl --user show -p DropInPaths,StartLimitIntervalUSec,Restart,RestartUSec,RestartSteps,RestartMaxDelayUSec,MainPID,NRestarts kordrun-audit.service`:
     the drop-in is listed, `StartLimitIntervalUSec=0`, `Restart=always`, `RestartUSec=5s`, `RestartSteps=8`,
     `RestartMaxDelayUSec=5min`, and `MainPID` and `NRestarts` did not change.
- Upgrade: install the new file the same way (`daemon-reload` does not restart the unit).
- Rollback: delete `10-resilience.conf`, `rmdir` the `.d` directory, `daemon-reload`, and expect an empty `DropInPaths` and
  `RestartSteps=0`, with `RestartUSec` and `StartLimitIntervalUSec` equal to the values recorded in the backup taken
  before the change (they come from the unit file, not from this repository).
- Back up the unit file and the Windows scheduled-task definitions (`Export-ScheduledTask`) before any change.
- **No automated root use.** Nothing in Kordrun runs as root or installs units. The launcher's only automated action is a
  non-root `systemctl --user --no-block start kordrun-audit.service`.

## Lock ownership and stale-lock recovery

`sync.lock`, `journal.lock` and the launcher's `launcher.lock` are **owner locks** (`tools/workflow/owner-lock.mjs`). A
lock is a JSON record naming its owner (PID, start time, platform, hashed host name, and on Linux the boot ID and PID
namespace). The writer normally publishes the complete record by hard-linking a temporary file into place. When hard
links are unavailable, it creates the lock exclusively (`wx`), writes the record, then confirms its token under a guard
for that file identity before claiming ownership. A crash during this fallback can leave an incomplete lock.

For a refused acquisition, inspect `lock.diagnostic` in sync or launcher run
JSON. The [failure stages and attempt counts](RELEASE.md#diagnose-a-lock-refusal)
also apply here. The surrounding report identifies the lock. Only the diagnostic
projection is suitable for sharing. Operator reports can include private tokens,
file identities and unlock guidance. Keep the full report private. A missing
diagnostic in older evidence leaves the failure stage unknown. Verification
output can also be truncated or withheld. A test failure location by itself
cannot establish a lock verdict.

A lock is **never recovered because it is old**.
It is recovered only when its owner is proven dead (below) or when it is invalid
and its file identity stayed unchanged for 5 s. The first matching row wins; only `dead` is recovered:

| # | Condition | Verdict (reason) |
|---|---|---|
| 1 | Invalid record (no owner named) | invalid; recoverable after 5 s unchanged, busy `invalid-young` before that |
| 2 | Platform or host differs or is missing | unverifiable (`another-machine-or-os`) |
| 3 | Linux, boot IDs differ | dead (`previous-boot`) |
| 4 | Linux, PID namespace differs or is missing | unverifiable (`other-pid-namespace`) |
| 5 | Process does not exist (`kill 0` gives ESRCH) | dead (`no-such-process`) |
| 6 | The PID is this process | same start time: live (`own-process`); different: dead (`pid-reused`) |
| 7 | Linux, process alive | start ticks equal: live (`owner-alive`); different: dead (`pid-reused`); lookup failed: unverifiable |
| 8 | Windows or macOS, process alive | creation time later than the recorded start by more than 5 s: dead (`pid-reused`); otherwise live |
| 9 | Row 8 lookup unavailable | unverifiable (`process-table-unavailable`) |

- Rows 2 to 7 are cheap. Row 8 needs a process-table lookup and runs only after a requested wait for release has
  expired; its live and unverifiable results are cached per lock instance for the process lifetime. On Windows the
  lookup is one Windows PowerShell process (20 s timeout) that reads the exact start time with `Process.StartTime`, in
  UTC. Only when Windows denies access (system and protected processes) does it fall back to the CIM `CreationDate`
  (a local time); when that local time is ambiguous (the daylight-saving fall-back hour) it takes the earliest candidate,
  which can only make a live owner read as live. Any other failure gives `unknown` (unverifiable), never a guess. It
  measured about 0.4 to 0.8 s. On macOS it reads `ps -o lstart=`. The runtime's own writes (hooks) never run the
  lookup: the first time a process meets such an owner it polls for release for the whole wait (about 5 s for the
  journal lock) and then reports it `unverified` (`lookup-deferred`); later writes of the same process report it at
  once while that owner holds the lock. The rule is one-sided: a quickly
  reused PID whose new process started within 5 s of the old owner reads as live, which costs availability until the
  process that reused the PID exits, never an unsafe takeover.
- Locks written by older runtimes (schema 1) are judged by the one-sided rules above and are `unverifiable` where they
  cannot be proven.
- Recovery is serialized by a guard chain `<lock>.break-<hash>-<n>` next to the lock. The recoverer re-reads the lock
  under its guard, renames it aside (`<lock>.stale-*`) and then deletes it, only while it is still the judged instance.
  A guard has ended only when its owner is proven dead by the same verdict table, or it is this very process (same
  machine and exact start). A guard that carries this PID but another platform, host, namespace or start time is judged
  like any other. **A guard whose owner cannot be verified blocks recovery, and `runtime sync unlock` too**, with
  `recovering` / `guard-unverifiable`; see [Safe manual recovery](#safe-manual-recovery).
- **Leftover files.** Finishing a guard chain removes only its published, numbered guards.
  The next holder keeps its own chain and sweeps old numbered guards and files moved aside during recovery.
  It removes temporary lock and guard files ending in `.tmp-<pid>-<random>` only when it can prove the writer
  has exited. For a complete lock or guard record, the PID must match the filename and rows 2–7 must give
  `dead`. For an incomplete record, the PID in the filename must no longer exist (`ESRCH`). Cleanup leaves
  live and unverifiable writers’ files alone, with no age threshold or extra wait.
- **Exclusive creation on Windows.** If the hard link and the first exclusive open (`wx`) both return `EPERM`
  when publishing a lock or guard, the writer retries `wx` immediately. If that also returns `EPERM`, the writer
  waits one poll interval capped by `guardWaitMs` and tries `wx` one final time. This last attempt requires a
  positive, finite delay, so `guardWaitMs=0` allows only the immediate retry. At any step, `EEXIST` sends the
  writer back to the usual owner or guard checks. A persistent denial remains an error.
- **Sharing violations** (Windows: `EBUSY`, `EPERM`, `EACCES` while another program holds the dead lock or an
  acknowledged outbox file open) are retried for up to 5 s. The retry is reported as `retry: { code, attempts,
  waited_ms }` (inside `lock` for a lock, as `outbox_retry` for the outbox), also when it succeeded. If it still fails
  the result is busy with `lock-in-use`, or pending `outbox-unlink-failed`, and a later run recovers it.
- Waits: `sync.lock` is tried once (a live owner gives `busy` at once). `journal.lock` waits up to about 5 s, but a process
  waits for a given live owner (same lock file and token) at most once: after that owner has outlasted one whole wait,
  later calls of the same process return busy at once. Each call still re-judges the owner, so a lock whose owner ended
  is recovered as usual.
- **Machine identity** is a hash of the host name, so host names must be unique among the OS instances that share a
  store. WSL's host name defaults to the Windows one, so the host does not tell them apart: a lock left by Windows or by
  WSL is `unverifiable` from the other because the platform differs.
- **Mixed-version window.** Runtimes without this change still take over `journal.lock` by age (30 s) and may unlink a
  recovered lock without a guard, which can produce two owners. An old creator stalled for over 5 s can lose its lock.
  **Operating rule: upgrade every runtime that uses one sync store together**, and point the launcher's per-project
  `runtime` at the same installed runtime the hooks use.
- **Removing a lock by hand:** `runtime sync unlock <task-dir> --lock sync|journal (--token <t> | --identity <id>)` removes
  exactly that lock instance, under its guard, only while it is still the instance named. A live owner (including a
  process-table lookup) and an invalid lock younger than 5 s are refused. Take the token (or, for an invalid lock, the
  identity) from the busy result's `lock` field or from `runtime sync status`. Use it only for an `unverifiable` or
  `unverified` lock, and only when no Kordrun sync of that task runs anywhere. Exit 0 removed, 1 refused or not found,
  2 usage; the output's `outcome` is `removed`, `not-found`, `refused-live` or `refused`.
- Test hooks (never set in real use): `KORDRUN_TEST_SYNC_EXIT_AFTER=<point>` exits with code 75 at a named crash point
  and `KORDRUN_TEST_SYNC_SIGNAL_DIR` marks a retry window.

## Sync results, status and failure categories

Every `runtime sync` task result (and the automatic `audit_sync` field) has `status`, a `category`, `progress`
(`batches`, `documents`, `revisions`, `requests` uploaded this run) and `duration_ms`. An explicit sync also has
`pending_before`. A busy or pending result also has a top-level `reason`, and a busy result has `lock` (the lock report:
`verdict`, `reason`, `holder_pid`, `age_seconds`, `token`, `identity`, `guidance`, `retry`). Guidance names the lock by
label (`sync/<task id>/<lock file>`), never by machine path.

| `category` | When | Top-level `reason` |
|---|---|---|
| `synced` | everything sent | |
| `budget` | the per-task budget or `--deadline-seconds` ran out; no backoff is set | `deadline` |
| `busy` | live owner, invalid lock under 5 s, or a recovery in progress | `lock-held`, `lock-invalid-young`, `lock-recovering` |
| `journal-busy` | the journal lock was busy (`journal_busy: true`) | `journal-busy` |
| `lock-unverifiable` | owner cannot be verified, or the lookup was skipped | `lock-unverifiable`, `lock-unverified` |
| `lock-error` | a file system error or a sharing violation that outlasted the retry | `lock-in-use`, `lock-error` |
| `backoff` | automatic sync is waiting out a backoff | |
| `rejected` | content refused (409 or 422), or a permanent refusal | |
| `service-unreachable` | connection refused or reset | |
| `connect-timeout`, `request-timeout`, `tls-failed`, `network`, `http-5xx` | the failed request's class (`status: offline`; `last_error.code` keeps the transport code) | |
| `not-configured` | no central settings or credential | |
| `error` | anything else | |

Other pending reasons: `journal-read-failed`, `outbox-unlink-failed` (with `code`), `round-limit`. A busy or budget
result sets no backoff. Exit codes of `runtime sync`: 0 only when every task is `synced`, otherwise 1; 2 usage; 3 a
precondition.

`runtime sync status` (no network) adds per task `consecutive_failures`, `last_attempt_at`, `last_category` and `locks`
(each existing lock with `verdict`, `reason`, `holder_pid`, `age_seconds`, `token`, `identity`, read with the cheap rules
only, so a holder that needs the process-table lookup shows `unverified`).

`--deadline-seconds N` (1 to 3600; anything else is a usage error) sets one overall deadline. With `--all`, tasks run
least recently attempted first, and tasks not reached are listed with `status: pending`, `reason: deadline`,
`category: budget`, `not_reached: true`; the output adds `deadline_reached` and `duration_ms`. Without the flag, `--all`
still runs least recently attempted first and an explicit request times out after 60 s instead of using what is left of
the 120 s budget; when the budget runs out the result is `budget` (before this change a request cut off by the budget
gave `offline`, `timeout` and a backoff).

## Scheduled sync and monitoring

`kordrun sync-launcher run | status | unlock --token T | task-xml | notify-test [--config F] [--json]` is a scheduled
monitor for the central audit sync. It is **fixture-tested only and not deployed**; follow-up F001 corrected three
defects that an independent review found in it (false recovery and late incidents, a launcher lock that could not be
taken without anyone noticing, and blocked documents reported as healthy). The corrections are fixture-tested only too.
Its WSL diagnosis and notifications work on Windows only. Exit codes differ from the table in `kordrun --help`:

| Verb | Exit codes |
|---|---|
| `run` | 0 a completed run, or a harmless overlap; 5 `launcher-lock-blocked` or `launcher-stuck` (see [Sync launcher lock](#sync-launcher-lock)); 1 an unwritable state folder, `state-write-failed` or an unexpected error; 2 invalid, missing or unusable config, or usage |
| `status` | 0; 3 not configured; 4 an open incident, a pending notification, a stale last run (none for three intervals) or an active launcher-lock problem; 2 invalid config or usage |
| `unlock --token T` | 0 removed; 1 refused (a live owner, a token that does not name the current lock, a directory, a missing or unidentified file); 2 usage or config |
| `task-xml` | 0 rendered (also when it warns that the entry is not pinned); 2 usage, a missing or invalid config, or a render failure |
| `notify-test` | 0 shown; 1 failed |

**Each run** (single instance through `launcher.lock`; a run that does not get it never probes, syncs or starts the
unit, and writes no `state.json`, `sync-latest.json` or `history.jsonl`; see [Sync launcher lock](#sync-launcher-lock)):
1. Probe `GET /v1/health` on the service URL from the machine-local `audit-central.json` (3 s timeout). The URL must be
   a loopback address; otherwise nothing is probed and only the project results are watched. The URL is never logged.
2. If unhealthy and `distro` and `uid` are configured, diagnose the user unit read-only
   (`systemctl --user show -p ActiveState,SubState,NRestarts kordrun-audit.service` through `wsl.exe`). Substates:
   `unit-inactive`, `unit-failed`, `unit-activating`, `crash-looping`, `api-unresponsive`, `unit-unknown`,
   `user-manager-inactive`, `wsl-unavailable`. `SubState=auto-restart` is `unit-activating` (or `crash-looping` when
   `NRestarts` rose since the previous run), whatever `ActiveState` says: systemd is already restarting the unit.
3. The only automated action is a non-root `systemctl --user --no-block start kordrun-audit.service` (it queues the
   start job and returns at once), when all hold: the substate is `unit-inactive` or `unit-failed`,
   `service.auto_start` is on (default), no valid `maintenance.json` exists, the service was unhealthy for at least 2
   consecutive runs, and the backoff allows it (5, 10, 20, 40, then 60 min between starts). No other substate is
   started, including `unit-activating` and `crash-looping`. `user-manager-inactive` and `wsl-unavailable` get no
   action; their notification carries the manual steps.
4. Run `runtime sync --all --deadline-seconds <deadline_seconds>` for every configured project, even when the probe
   failed. A project that is not reached or fails does not stop the others. The child is killed after
   `deadline_seconds + request_timeout_seconds + watchdog_grace_seconds` (default 210 + 60 + 60 = 330 s).
5. Classify every listed task, update the conditions, merge a notified lock incident (see
   [Sync launcher lock](#sync-launcher-lock)), advance the incident machine and send local notifications, judged on the
   state after the merge and the advance: first the incident or reminder notice that is still true, or the owed recovery
   notice when the run is healthy on its own evidence, then, if a lock incident was merged and the incident stays open, a "lock cleared"
   notice. A retained notice that is no longer true is dropped (see the retry rules under
   [Incident rules and notifications](#scheduled-sync-and-monitoring)).

**Legacy mode.** If an installed runtime refuses `--deadline-seconds` (a `usage` diagnostic), the launcher runs
`runtime sync <task>` per task with uploadable pending work, least recently attempted first, against the same deadline,
and tries the flag again after 24 h. Tasks with only blocked documents are listed but never spawned. A runtime without
this change also lacks the new locks (mixed-version window).

**Task outcomes.** The launcher classifies every task the runtime lists (every entry of `sync --all`, including those it
did not reach; in legacy mode every task of `sync status` together with the per-task runs).

Two kinds of upload evidence are kept apart:
- **Current-run evidence (C):** uploads this run acknowledged. In new mode that is the task's `progress` above 0. In
  legacy mode it is the invocation window: a `last_success_at` in the run's output or in `status_after` later than the
  task's entry in `status_before` (an entry that says "never" counts any success).
- **Between-runs evidence (H):** a success that happened between scheduled runs, for example by autoSync, a manual
  sync or another process. In new mode that is a `last_success_at` later than at the previous observation of the task
  (a task seen for the first time counts a success within the last interval). In legacy mode it is a success later
  than the task memory when `status_before` has no entry for the task.
- Pending falling by itself is never evidence (in legacy mode it stays the `progress` display figure), and neither is
  a `rejected` result.

H says only that uploads worked at some earlier time. It says nothing about this run, so it can never hide a failure
that this run observed. Each task gets one outcome:
- `resolved`: `synced` and not rejected.
- `progressing`: a stalled kind (`busy`, `journal-busy`, `budget`, `backoff`) with C or H: another process or an
  earlier pass is draining the task. When it rests on H alone it is marked `historical`: it clears the task's condition
  but never proves a recovery (see the recovery obligation below).
- `held`: an explicit failure (every failed kind except `rejected`: network, `service-unreachable`, timeout, tls, http,
  `error`, `invalid-output`, `not-configured`, `lock-error`, `lock-unverifiable`) **in a run that itself acknowledged
  uploads (C)** before failing. H never makes a failure held. See the partial-progress rule below. A legacy timeout or
  watchdog kill is never `held`: with C it is a progressing `budget` pass (the legacy runtime has no deadline signal)
  marked `interrupted`, which clears its condition but never proves a recovery; without C it is unresolved.
- `waiting`: not reached (new mode), or planned but not attempted in this run (legacy mode, with uploadable pending). Its
  condition is carried unchanged. In legacy mode a listed task that was not attempted and has nothing pending and no
  rejection is `resolved`.
- `unresolved(kind)`: everything else, including an explicit failure with H alone or no evidence. The kind is the
  runtime category (`rejected`, `network`, `backoff`, `budget` without progress, ...), and a busy or journal-busy lock
  is unresolved from its first sighting, with no extra stall threshold. In legacy mode a timeout or watchdog kill
  without C is unresolved (`network` or `watchdog-killed`).

**Partial progress, then a failure (rule R-C).** When a run acknowledges some batches for a task and then ends in an
explicit failure, the task is `held`:
- its condition is created if absent (with this run's kind, `since` now, 0 runs and no observed time) or keeps its
  runs and time and takes this run's kind;
- it is visible: the task, project and run health are `failed`, and the condition shows in the summary and in `status`;
- it is not observed in that run, so it adds no observed time and does not count toward the incident threshold;
- it keeps the incident from closing and holds an owed recovery, because the condition set is not empty;
- a later run clears it (resolved or progressing) or observes and times it (a failure without C), from that run on;
- the 6 h `slow-drain` cap still applies.

Why: a batch that keeps failing stays first in the outbox, so a persistent failure produces runs that upload nothing,
and those are observed and timed as usual. A run that uploads something every time and still ends in a failure is an
intermittent service that keeps draining, which must not alert after 30 minutes. Timing every such failure would alert
during legitimate drains; ignoring it (the behaviour before F003) hid it completely when no condition existed and could
let a recovery out of a run that exited 1.

**Conditions.** `state.json` keeps the open conditions, written by the holder only. The keys are `<project>/<task>`
(the task's sync condition), `<project>/<task>/blocked` (blocked documents), `<project>/*` (a project-level failure) and
`*` (run level); in the file the parts of a key are joined by a tab character. Each has a kind, the time it started (`since`), the number of observed runs and the observed time.
- Kinds in addition to the runtime categories: `blocked`, `busy`, `journal-busy`, `not-reached`, `slow-drain`,
  `task-missing`, `listing-empty`, `state-corrupt`, `service`.
- A kind change keeps `since`, so continuity holds across category changes and task order.
- A task's condition is cleared only by observing that task `resolved` or `progressing`. A synced sibling task, a
  healthy project, another project and a healthy probe never clear it, so **nothing masks another condition**. A `held`
  task creates or keeps its condition without observing it (rule R-C above).
  **Restored connectivity alone is not recovery**: a healthy probe clears only the run-level `service` condition.
- Blocked documents have their own key and are cleared only by observing a blocked count of 0; progress does not clear
  them.
- Project-level conditions are spawn errors, invalid output, a `sync status` error, a new-mode watchdog kill, exit 3
  (not configured), `not-reached` (the project has uploadable pending but no task was reached or attempted in the
  run) and `listing-empty` (a listing that shrank from above 0 tasks to none). A valid output with a task reached or
  attempted, or with nothing pending, clears `not-reached`; a non-empty listing clears `listing-empty`.
- **`slow-drain`** (a stalled condition): a task with uploadable pending above 0 that has not been observed synced for
  `reminder_hours` (6 h; for a task never seen synced, since its first sighting) is unresolved even while it keeps
  progressing. A drain is therefore exempt only for a bounded time.
- **`task-missing`** (stalled): a task absent from a valid listing is kept, not dropped, if it had a condition, pending
  or blocked data at its last observation. It clears only when the task is observed again, resolved or progressing. A
  task that had nothing at stake is forgotten silently.
- **`state-corrupt`** (stalled, run level): `state.json` could not be parsed. The run logs it and starts a rebuild. The
  open incident, its pending notice, the owed recovery and the task memory are lost with the file: a problem that persists
  is notified again only after a new threshold, and one that recovered gets no recovery notice. The same rebuild starts when an older
  `state.json` has no conditions (an upgrade).
- **Rebuild rule:** until every listed task has been observed `resolved` or `progressing` at least once since the
  rebuild, the incident cannot close, even when the condition set is empty. A task whose progress rests only on the
  first-sighting rule (a success within the last interval at its first sighting, no progress counts) is cleared as
  before when it is progressing, but does not count as seen for this rule.
- Conditions of projects that are no longer in the configuration are dropped with a log event. If that empties the set
  and no condition was cleared by observation in that run, and the run merged no notified lock incident, the incident
  closes silently: its pending notice is dropped and a recovery owed for that incident ends. A recovery still owed for an **earlier** incident survives and is sent in
  that healthy run, subject to the recovery conditions below. If a condition was cleared by observation, or the run merged a notified lock incident (its lock
  has cleared), the incident closes with the one recovery notice, subject to the recovery conditions below: when they do
  not hold (for example a task progressed only on between-runs evidence), the incident still closes, the recovery stays
  owed and held, and the next run that meets them sends it.
- Display health of a condition: `blocked`, `busy`, `journal-busy`, `backoff`, `budget`, `slow-drain`, `task-missing`,
  `listing-empty`, `not-reached` and `state-corrupt` are `stalled`; every other kind (the failure categories, `service`,
  `rejected`) is `failed`. `waiting` is `neutral`; a `held` task has the health of its kind (`failed`). Ranking:
  **failed > stalled > neutral > progressing > healthy**. A project or run is `healthy` only when it has no condition
  and every task is resolved or progressing. A run is also `failed` when the probe was unhealthy and no task in any
  project has current-run evidence (C); that same test decides whether the run-level `service` condition is observed,
  so run health and conditions always agree, and progress between runs never hides a failed probe.

**Incident rules and notifications.** The incident follows the condition set.
- A run that observes at least one condition starts a degraded period. Time accumulates **once**, on observed time: each
  observed run adds the time since the previous observed run (`Δ`), capped at `cap`. With `I` the interval and
  `S = min(I / 2, 60 s)` (a slack for the jitter of real start times),
  `cap = I × max(1, ceil((D + S) / I)) + S`, where `D` is the duration of the previous holder run (state field
  `last_run_duration_ms`, written by holder runs only; overlap and blocked runs never update it), and `D` is 0 for the
  first run after an upgrade or after a run that wrote no state, so the cap is then `I + S`. The cap allows for the triggers Task Scheduler skips while a long run is still
  active (IgnoreNew). There is no gap rebase: a longer gap (sleep, shutdown) counts at most `cap` and neither resets nor
  discards what was accumulated.
- It becomes an **incident** when the observed time plus `S` reaches `incident_after_minutes` (30), at least
  `min_consecutive` runs (3) observed a condition and `boot_grace_minutes` (10) of system uptime have passed. A busy lock
  seen from the first run therefore opens the incident at about the 30-minute mark, within the slack `S` and the jitter of
  the start times, and not a whole interval later. One notification is sent.
- A progressing drain that is not `slow-drain` opens no incident. Held and waiting conditions are not observed, so they
  neither add time nor reset it; a held condition still keeps the incident from closing.
- A reminder follows every `reminder_hours` (6) while it stays open: it is due when the time since the last reminder (or
  since the incident notice) plus `S` reaches `reminder_hours`, because the notice time is stamped after the toast.
- It **closes only when the condition set is empty** through observation (and the rebuild rule allows it). Partial
  recovery keeps it open. An incident whose notice was never delivered closes silently.
- **Recovery obligation.** Once an attention notice is delivered (the incident notice, a reminder, or a lock incident
  that a holder run merges), a recovery notice is owed for the incident of the most recent such notice (`state.json`
  field `recovery_owed`). It is sent only by a holder run that is **healthy after its merge and incident advance**: no
  open condition, no incomplete rebuild and the incident closed, and, since F003, **a run health of `healthy`,
  `progressing` or `neutral`, no task that progressed on between-runs evidence alone** (the `historical` marker) **and no
  legacy timeout or watchdog pass converted to a progressing `budget`** (the `interrupted` marker). A run that rests on
  H alone may clear conditions and close the incident, but it does not prove recovery, because only this run's own
  uploads show that sync works now; an interrupted legacy pass also clears its condition, but the run itself failed. In
  any other run the recovery is **held**: not sent and not counted as an attempt; the hold reason is saved as
  `recovery_owed.held_reason`: the first that applies of `state` (a condition, an incomplete rebuild or an incident that
  is not closed), `run-health`, `historical` and `interrupted`. A `state.json` without it is still read. A held
  recovery never delays an incident or reminder notice: a new outage is notified from its own start, and the recovery
  that follows names the incident of the latest delivered notice. Runs that did not get the lock (exit 5) and overlap
  runs never touch it.
- **Retries.** A notice that fails to send is retried on later runs, but only while it is still true: a retained
  incident notice only while its incident is open and not yet notified, a retained reminder only while its incident is
  open and notified, and a recovery only in a healthy run (a failed recovery is retried by the next healthy run). A
  newly queued incident or due reminder takes the slot; a retained notice that is no longer true is dropped and logged
  (`notification_superseded:<kind>`). Every send, first or retried, builds its body from the current run's substate
  and conditions; the incident time and the attempt counters are kept.
- **Invariant:** no recovery notice is ever delivered in a run that is not healthy (in particular never in a `failed`
  or `stalled` run, never on between-runs evidence alone, and never in a run with an interrupted legacy pass), and
  after a delivered attention notice the first healthy run whose toast succeeds delivers exactly one recovery notice,
  with no second one before a new attention notice. The exceptions are a configuration close (above), a corrupt
  `state.json` (above) and a failed write of `state.json`, after which a notice already sent can be sent again (see
  Limitations).
- Bodies carry the counts of open condition kinds ("Open conditions: 2 blocked, 1 busy.")
  and never paths. For blocked documents they add the guidance below; for the two manual substates they point to
  [Safe manual recovery](#safe-manual-recovery). The titles are `Kordrun audit sync needs attention`, `Kordrun audit sync
  is still failing` (reminder) and `Kordrun audit sync recovered`.
- Dead-man limit: if the scheduled task never runs, nothing notifies. The same holds when every holder run is stopped by
  the 15-minute task limit and so never records an observation (see Limitations). `kordrun sync-launcher status` then
  reports `stale` (no run for three intervals) with exit 4, and a missing config makes `run` exit 2.

**Blocked documents.** A file over 2 MiB or with an unsafe name is never uploaded, in either runtime format. The launcher
reports it apart from the uploadable backlog:
- `blocked` is counted per project (in `sync-latest.json`, `history.jsonl` and `status`), beside `pending_after`, which
  stays the uploadable backlog.
- A task with blocked documents has a `blocked` condition (stalled) that notifies under the incident policy, and the
  notice says: list them with `runtime sync status` in the project, then split, move or rename the files over 2 MiB or
  with unsafe names. The launcher never retries them.
- It is distinct from `rejected` (content refused by the service; failed), a network failure (failed), a `budget` result
  without progress (stalled) and an incomplete sync.
- `journal_set_aside` (journal revisions that failed to parse and were set aside; the current content is re-journaled and
  uploaded) is an **attention item only**: it has no health effect, a rise is logged, and `status` lists it.

**Config** (machine-local `sync-launcher.json`, default `%LOCALAPPDATA%\Kordrun\` on Windows; `--config` is required
under the isolated-trial guard). Strict JSON, `schema_version` 1:

| Key | Default | Meaning |
|---|---|---|
| `projects[]` | required | `name`, and absolute `cwd`, `node` and `runtime` (the same installed runtime the hooks use) |
| `distro`, `uid` | none | both or neither; enables the WSL diagnosis |
| `deadline_seconds` | 210 (1 to 3600) | passed to `runtime sync --all` |
| `request_timeout_seconds` | 60 (60 to 600; below 60 is a `range` problem) | adds to the watchdog; the runtime's own request timeout is 60 s |
| `watchdog_grace_seconds` | 60 (0 to 600) | adds to the watchdog |
| `parallel` | true | projects in parallel |
| `incident_after_minutes`, `min_consecutive`, `boot_grace_minutes`, `reminder_hours`, `interval_minutes` | 30, 3, 10, 6, 5 | incident rules and task interval |
| `retention` | `days` 14, `max_runs` 2000 | run logs and history; `min_consecutive` above `max_runs` is refused with the config problem `exceeds-max-runs` (the lock ledger counts runs from the retained logs) |
| `service.auto_start` | true | allow the non-root unit start |
| `state_dir` | `sync-launcher` next to the config | state folder |

**State folder:** `logs/run-<stamp>-<pid>.jsonl` (one log per run, no URLs, credentials or project paths),
`sync-latest.json`, `history.jsonl`, `state.json`, `launcher.lock`, `alerts/` (the lock ledger, see
[Sync launcher lock](#sync-launcher-lock)) and the optional `maintenance.json`
(`{ "until": "<ISO time at most 24 h ahead>", "reason": "<text>" }`). While valid it suppresses only the automatic unit
start; incidents still open. An invalid or expired file is ignored and logged as `maintenance_invalid`.

**`kordrun sync-launcher status`** reads these files and the newest run log (by modification time) and prints one block;
`--json` adds the fields: `health` (also `progressing`, `launcher-lock-blocked`, `launcher-stuck`), `stale`,
`notification_pending`, `incident` (with `observed_minutes` and `observed_runs`), `launcher_lock` (the active lock
problem: `verdict`, `reason`, `code`, `holder_pid`, `age_ms`, `since`, `notified`, `token`, `class`, `guidance`; null when
there is none; `token` is shown only when it matches `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` and is otherwise null, and then
the guidance points to [Sync launcher lock](#sync-launcher-lock) without an `unlock` command), `conditions` (per open condition: `project`, `task`, `blocked`, `kind`, `since`, `runs`,
`observed_minutes`), `attention` (`journal-set-aside` counts per project), `rebuild`, `state_unreadable` and per project
`pending_after`, `blocked` and `journal_set_aside`. `notification_pending` (also in `sync-latest.json`) is true while an
incident or reminder notice waits to be delivered, or while a recovery is owed outside an open incident (held, or
failing to send); during an open incident the owed recovery alone does not count. `pending_notification` gives `kind`,
`state` (`retrying`, or `held` for a recovery that the last holder run could not send because sync was not yet
healthy, the run was failed or stalled, a task progressed on between-runs evidence alone, or a legacy pass was
interrupted by a timeout or watchdog kill; `status` judges this from the state that run saved and runs no check of its own),
`incident_id`, `attempts` and `last_code`; `recovery_owed` names the incident a recovery is owed for, with its
`held_reason` (`state`, `run-health`, `historical` or `interrupted`; null after a send attempt or in an older state).
Exit 4 while any of
an open incident, a pending notification, a stale run or an active `launcher_lock` holds.

**Install and upgrade (after merge; the packaged `kordrun` is not used by the scheduled task).**
1. At the merged commit, copy the six-file closure into `<app>\` (for example `<launcher dir>\app\<commit>\`), keeping
   the repository layout: `tools/cli/sync-launcher-cli.mjs`, `tools/workflow/sync-launcher.mjs`, `owner-lock.mjs`,
   `audit-central-config.mjs`, `config-json.mjs` and `machine-local.mjs`. They import only `node:` builtins and each
   other, so the pinned copy does not change when the plugin is updated.
2. **Write the manifest by hand (no tooling).** `<app>\manifest.json` is a JSON object with the source commit and the
   SHA-256 of each of the six files, keyed by relative path, for example
   `{ "commit": "<commit>", "files": { "tools/cli/sync-launcher-cli.mjs": "<sha256>", ... } }`, with the hashes taken
   from the copied files (`Get-FileHash -Algorithm SHA256 <file>`). After copying, check it: recompute each hash from
   the copied files and compare it with the hash of the same path at that commit (`git show <commit>:<path>` piped to a
   hash tool, or a hash of a clean checkout of the commit). Stop on any difference.
3. Write the machine-local config. 4. `node <app>\tools\cli\sync-launcher-cli.mjs notify-test` must show a toast.
5. **Render the task only from the pinned copy,** so the task's action points into it:
   `node <app>\tools\cli\sync-launcher-cli.mjs task-xml --config <cfg>`, and review the XML (a logon trigger plus a
   repeating trigger, no parallel instances, a 15 min limit, a least-privilege interactive user). The XML embeds the path
   of the script that rendered it. `task-xml --json` reports `pinned: true` only when `<app>\manifest.json` exists beside
   the entry's `tools\` folder, and `false` otherwise; when false it also prints one stderr line
   `warning (not-pinned): ...`. Nothing refuses: the rule is the operator's. The `pinned` flag proves that a manifest
   exists, not that its hashes were checked.
6. Export the existing task first (`Export-ScheduledTask`), then register: `schtasks /create /tn <task> /xml <file> /f`.
7. Run `... run` once and check `sync-latest.json` and `kordrun sync-launcher status`; start a second run during a
   scheduled one and check that it records `overlap` in its run log.
- Upgrade: copy the new closure into a new `<app>` folder with its own manifest, render and re-register the task, keep
  the old folder until the new one has run healthy.
- Rollback: re-import the exported task XML, restore any previous script, and delete the `<app>` folder. Logs and state
  may stay.

**Limitations (stated plainly).**
- `conhost.exe --headless`, the wrapper in the task XML, did not pass node's exit code through in the one check that was
  made (a hidden `Start-Process -Wait` run): Task Scheduler's "Last Run Result" showed 0 although node exited 5. It was
  not checked under a real scheduled task. Exit 5 is visible in a direct run, in the `end` line of the run log
  (`exit_code`) and through `status`.
- Stuck detection mainly catches manual runs. With the defaults the stuck threshold (below) is longer than the task's
  15-minute limit, so Task Scheduler is expected to stop a scheduled holder first, and its lock is then recovered as dead
  by the next run. That stop was not verified under a real scheduled task.
- A holder stopped by the 15-minute task limit records no observation (it never saves `state.json`), so accumulation of
  observed time slows during such runs. If **every** holder run is stopped by the limit, no observation is ever recorded
  and nothing notifies; only `kordrun sync-launcher status` shows it (`stale`, exit 4). Example: several projects with
  `parallel` false against a hung service, whose per-project worst cases add up past 15 minutes. Keep the serial worst
  case under 15 minutes (the stuck-threshold formula below without the final `interval_minutes`), or use
  `parallel: true`. There is no configuration check for this.
- A write failure of `state.json` in a holder run stops notices: the incident state does not advance, so no notice is
  sent (or a notice already sent is repeated), the run exits 1 and `status` becomes stale (exit 4).
- Alternating pre-lock blocks and sync failures, each just under the threshold, never notify: markers that were never
  notified are deleted by the next holder run, and a blocked period counts as a gap in observed time.
- The lock notice threshold uses wall-clock time since the `.since` marker (the first blocked run, or the lock's creation
  for a stuck holder), with the slack `S`, not the observed-time accumulation of the sync incident.
- With an unwritable state folder no notification is sent (it could not be deduplicated): the run exits 1 and `status`
  reports `stale`.
- A valid listing with no tasks is reported healthy: it cannot be told apart from a project that has no tasks. Only a
  listing that shrinks from above 0 tasks to none is a `listing-empty` condition.
- Content refused with HTTP 422 is sent again on every explicit sync, and a copy is kept each time under `rejected/` of
  the task's sync folder. This is not new and is not changed here; it is a failed, notified condition, not a hidden one.
- Dead-man limit: if the scheduled task never runs, or every holder run is stopped by the 15-minute task limit (see
  above), nothing notifies; `status` shows `stale`.
- A holder run deletes every file of the lock ledger, including a claim another run might hold at that moment (the
  next run then notifies again at worst).
- A lock-ledger file that a holder run fails to delete is merged again by the next holder run, which can then send a
  second recovery notice (known, not fixed).
- While a due reminder keeps failing to send it is queued again on every run, so `status` shows `attempts` 1 and a
  `first_attempt_at` that moves forward; the body is current and delivery is unaffected (known, not fixed).
- Legacy mode (a runtime without `--deadline-seconds`) cannot tell its own uploads from another process's upload that
  lands inside the same invocation window (between `status_before` and `status_after`), so such an upload counts as
  current-run evidence: an explicit failure that follows it is `held` (visible, failed, blocking recovery) rather than
  observed and timed in that run (accepted, F003 G7). A timeout or watchdog kill that follows it is instead a
  progressing `budget` pass marked `interrupted`: it clears the task's condition (the F001 rule, kept because the legacy
  runtime has no deadline signal) and holds the recovery (`held_reason: interrupted`). Alternating "window success,
  then timeout" and "timeout" runs therefore clear the condition on every converted pass and may never reach the
  30-minute threshold (as before F003). The backstop is `slow-drain`: once the task has not been seen synced for 6 h,
  the converted passes become an observed `slow-drain` condition that is timed, so the incident alerts about 30 minutes
  later (at about 6.5 h with a healthy probe). With a failed probe the run-level `service` condition stays in the set
  on the runs without a window success, so the incident does not reset and alerts much sooner. New mode counts only
  the run's own acknowledged batches and is not affected.
- A recovery guard (`launcher.lock.break-*`) left by an owner that cannot be verified also blocks `sync-launcher unlock`
  (outcome `recovering`). Preserve the guard and follow [Safe manual recovery](#safe-manual-recovery).

## Sync launcher lock

The launcher takes `launcher.lock` in its state folder (an owner lock, see
[Lock ownership](#lock-ownership-and-stale-lock-recovery)) before it does anything else. It is **never taken over without
proof**: only a lock whose owner is proven dead is recovered, as for the sync locks.

**What a run that did not get the lock does.** It never probes, syncs or starts the unit, never writes `state.json`,
`sync-latest.json` or `history.jsonl`, and writes its own run log. By the report of the failed acquisition:

| Case | Verdict | Run result |
|---|---|---|
| A live holder no older than the stuck threshold | `live` | **Harmless overlap**: health `overlap`, exit 0, no notification, no alert files, and it writes none of `state.json`, `sync-latest.json` and `history.jsonl`. It applies log retention (below) |
| A live holder older than the threshold | `live` | `launcher-stuck`, exit 5 |
| Owner cannot be verified (another machine or OS, a failed process-table lookup) | `unverifiable`, `unverified` | `launcher-lock-blocked`, exit 5 |
| A recovery in progress or a guard that cannot be checked | `recovering` | `launcher-lock-blocked`, exit 5 |
| An incomplete lock file | `invalid-young` | `launcher-lock-blocked`, exit 5; it is normally recovered after 5 s, so the ledger rarely reaches its threshold for it |
| A directory in place of the file, an unreadable file, any other file system error | `error` | `launcher-lock-blocked`, exit 5 |

Every run that did not get the lock applies log retention and keeps its own log. Retention removes the oldest logs that
are not kept until at most `max_runs` remain (kept logs count toward `max_runs`), plus the age rule (logs older than
`retention.days`). Only a harmless-overlap run also keeps the newest log whose name ends in `-<holder_pid>.jsonl` (the
live holder's), when the holder PID is known; it keeps at most those two files. The holder's log is matched by PID only,
so after a PID collision an unrelated older log with that suffix could be kept instead. A blocked or stuck run keeps only
its own log, and also writes the ledger.

**Stuck threshold.** The longest a holder run can take in the configured mode, plus one interval: per project
(`deadline_seconds` + `request_timeout_seconds` + `watchdog_grace_seconds` + 30 s kill wait) for a new-mode attempt, plus
(60 s status + 30 s) + (`deadline_seconds` + 120 s + `watchdog_grace_seconds` + 30 s) + (60 s + 30 s) for legacy mode;
multiplied by the number of projects when `parallel` is false; plus the 3 s probe, two WSL calls of 20 s and two toasts of
30 s; plus `interval_minutes`. With the defaults and parallel projects that is 960 + 103 + 300 = 1363 s, about 22.7
minutes; serial with two projects it is 2323 s. Both exceed the task's 15-minute (PT15M) limit, which is why stuck
detection mainly catches manual runs.

**Alerts ledger (`alerts/` in the state folder).** Every file is created exclusively, with no read-modify-write. The key
`<key>` is a 16-hex hash of the verdict class and the lock instance (its token, or its file identity for a file without a
record; verdict, reason and code when there is no identity).
- `prelock-<key>.since`: the first blocked run, published once. For a stuck live holder it is the lock's creation time
  (the run time minus the lock's age; the run time when the age is unknown), so the stuck threshold and the notice
  threshold do not add up. For a blocked lock it is the first blocked run.
- `prelock-<key>.notifying`: the claim (an owner lock) held while a toast is sent. A claim left by a killed process is
  recovered by the owner-lock rules.
- `prelock-<key>.notified`: written only after the toast succeeded.
- `prelock-<key>.reminder-<n>.notifying` and `prelock-<key>.reminder-<n>`: the same for the n-th reminder period.

A blocked or stuck run counts the newest `min_consecutive` retained run logs that carry the key. When that count is
reached, `incident_after_minutes` have passed since `.since` (allowing the slack `S` of the sync incident rules above, so
real start-time jitter does not delay the notice by one interval) and `boot_grace_minutes` of uptime have passed, it takes the
claim, re-checks `launcher.lock` (it aborts without a toast if the lock is now free, held by a live launcher within the
threshold, or a different instance), sends one notice (`Kordrun sync launcher needs attention`), and writes `.notified`
only if it was shown. After that it sends one reminder (`Kordrun sync launcher is still failing`) per `reminder_hours`
(the n-th reminder is due once `floor((now - notified + S) / reminder_hours)` reaches n). When the lock record's token is
safe (up to 64 characters, starting with a letter or digit, then letters, digits, `.`, `_`, `:` or `-`; that is
`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, what the log sanitizer leaves unchanged) the toast names
`kordrun sync-launcher unlock --token <token>`; otherwise it shows neither the token nor the command and points to this
section, and is still sent and recorded. The pre-lock threshold has no cap: it is wall-clock time since `.since`.
Each notice carries guidance for the case (below) and no path.

**The next holder run** merges notified markers into the sync incident (it opens, with the earlier start and the
marker's notification time, and a recovery is now owed for it) and deletes the ledger. Then the normal machine decides:
- While sync conditions remain (or an incomplete rebuild keeps the incident from closing), the incident stays open and
  one `Kordrun sync launcher lock cleared` notice says the lock no longer blocks but audit sync still needs attention,
  with the current conditions.
- With an empty condition set, the incident closes, also when the same run drops the conditions of a project removed
  from the configuration (a merge is never a silent configuration close). One `Kordrun audit sync recovered` notice is
  sent only if the recovery conditions hold (see the recovery obligation under
  [Incident rules and notifications](#scheduled-sync-and-monitoring)). Otherwise, for example when a task progressed
  only on between-runs evidence or a legacy pass was interrupted, neither notice is sent, the ledger is deleted, and the
  recovery stays owed and held until the next run that meets them.

A lock incident and a sync incident are one incident. Because the merge marks the incident notified,
a retained, undelivered incident notice is no longer true and is dropped; a reminder that is due is still sent, with a
current body, before the "lock cleared" notice. If the "lock cleared" notice cannot be shown, the markers are kept and
it is retried on the next holder run. If the recovery notice cannot be shown, the ledger is still deleted: the owed
recovery is kept in `state.json` and sent by the next healthy run. Markers that were never notified are deleted at once.

**Operator steps per case** (first confirm that no Kordrun sync launcher is running, for example no scheduled-task run is
active and no manual `run` is open):
- **Unverifiable or recovering lock** (the status block shows a token): `kordrun sync-launcher unlock --token <token>`.
  It removes exactly that instance through the same guarded path as `runtime sync unlock`. It refuses a live owner, a
  token that does not name the current lock, a directory and a file that is not a regular file. Afterwards run `run` (or
  wait for the next scheduled run) and then `status`: until a holder run has happened, `status` reads the newest log and
  the `.since` marker and keeps reporting `launcher_lock` with exit 4.
- **A directory named `launcher.lock`:** remove that empty directory by hand (`unlock` refuses it).
- **An unreadable lock file or another file system error** (the report shows a code): check the permissions of the state
  folder and that no other program holds the file open, then run again.
- **A stuck live holder:** Verify the scheduled task and process identity before intervening. A reused PID can
  belong to unrelated work. Wait for the verified owner to exit or escalate to the operator.
- **An incomplete (invalid) lock file:** wait for automatic recovery after the
  identity has stayed unchanged for five seconds. If it persists or a guard
  cannot be verified, preserve the files and escalate to the operator.

## Safe manual recovery

Nothing here is automated, and every step is safe to repeat. Check first, change second.

1. **See the state.** `kordrun sync-launcher status` (incident, last run, per-project category), `runtime sync status`
   (pending items, `locks`, `last_category`) and `GET <service_url>/v1/health`. Never delete the sync store while
   `sync status` shows pending items: it holds the only copy of un-uploaded records.
2. **The WSL user manager is not running** (`user-manager-inactive`): open the distribution, or start it as root:
   `wsl -d <distro> -u root --exec systemctl start user@<uid>.service`. With linger enabled it normally starts at
   distribution boot. This is the one root step; Kordrun never does it.
3. **The WSL distribution is not available** (`wsl-unavailable`): start the distribution (the keepalive task does this on
   its own when it runs), then repeat step 1.
4. **The unit is inactive, failed or in a long restart wait** (`U` as in
   [Service startup](#service-startup-and-recovery)). Run `U systemctl --user reset-failed kordrun-audit.service`
   alone: it is expected to clear the restart wait after a long crash loop (restarts otherwise wait up to 5 min), but
   that is not yet confirmed on a live unit, so check `RestartUSecNext` afterwards. Do not issue a start while the unit
   shows `auto-restart` or `activating`; it is restarting by itself. Start it with
   `U systemctl --user start kordrun-audit.service` only when it is `inactive` or `failed`.
5. **A sync lock is stuck.** A lock whose owner has ended is recovered by the next sync. If a result reports
   `lock-unverifiable` or `lock-unverified`, use `runtime sync unlock` as described under
   [Lock ownership](#lock-ownership-and-stale-lock-recovery), only when no sync of that task runs on any machine or OS
   that shares the store. A `live` lock is refused; wait for it.
6. **A recovery guard is stuck** (the lock report keeps showing `recovering` / `guard-unverifiable`, also from
   `runtime sync unlock`). The guard's owner cannot be verified, for example because it was left by another machine or OS.
   Check for active recoveries on every environment sharing the store. Wait and retry.
   Preserve the guard and escalate persistent conflicts to the operator.
   **Residual risk:** a stuck recovery guard (of a sync lock, or `launcher.lock.break-*` for the launcher lock) is the
   one case Kordrun cannot clear itself or through an unlock command.
7. **The launcher lock is blocked or stuck** (`kordrun sync-launcher status` shows `launcher_lock`, or runs exit 5; a
   notice titled `Kordrun sync launcher needs attention` arrived). Follow the case in
   [Sync launcher lock](#sync-launcher-lock). Verify the scheduled task and process identity.
   A reused PID can belong to unrelated work. Wait for the owner to exit or escalate to the operator.
8. **A task was removed on purpose and `task-missing` keeps the incident open** (or a project's tasks were all removed
   and `listing-empty` does). There is **no command to acknowledge a removed task**, and `state.json` must not be edited
   by hand. The condition clears only when the task is listed again and observed `resolved` or `progressing`, so:
   - if the data should still be uploaded, restore the task in the sync store (or fix the cause) and run `runtime sync`;
   - if it was removed deliberately and its unsent data is not wanted, remove the project from `sync-launcher.json` for
     one holder run (no scheduled run may overlap it) and add it back afterwards. **Check first:** in
     `kordrun sync-launcher status`, the removed task must be the project's only condition, and `runtime sync status` in
     the project must show no other task with pending or blocked data. Removing the project drops all of its conditions
     and its whole task memory **permanently**: another task that has vanished with unsent data is never flagged as
     missing again, because nothing remembers it; slow-drain clocks restart, so a slow drain can stay unflagged for up to
     another `reminder_hours`; the listing baseline and the legacy-mode detection reset; and a notified incident closes
     silently when no condition is left and none was cleared by observation in that run (otherwise it gets its one
     recovery notice). After the project is added back, a task is judged afresh only from its next observation, so a real problem
     that is still present opens a new incident after the usual thresholds.
   This is a known gap: the choice is the whole project, not one task. A per-task acknowledge command is a recorded
   follow-up in the [roadmap](WORKFLOW_PLATFORM_ROADMAP.md#workflow-platform-roadmap), not delivered.
9. **During planned maintenance** that stops the unit, create `maintenance.json` first so the launcher does not start it.
   Remove it afterwards. To stop automatic starts permanently set `service.auto_start` to false.
10. **A rejected task** (content refused): repair the file, then `runtime sync <task-dir>` (see Rejection of content).
11. **Blocked documents** (a `blocked` condition): list them with `runtime sync status` in the project, then split, move or
    rename the files over 2 MiB or with unsafe names. The condition clears when a run observes a blocked count of 0.
12. **Do not** roll back linger without a registered session, delete lock files while a process may be running, or edit
    `state.json` or recorded evidence.

## Reboot acceptance procedure

**Not performed; reboot resilience is not demonstrated.** Each step needs the owner's explicit approval for the restart or
shutdown. Record only placeholders (`<distro>`, `<user>`, `<uid>`) and command outputs in the task audit. Preconditions:
linger enabled, the drop-in installed, the launcher deployed and its last run healthy, backups taken, `runtime sync status`
shows no pending items.

1. **WSL shutdown.** Run `wsl --shutdown`; do not open a terminal. Wait for the keepalive to bring the distribution back.
   Expected: `loginctl --no-pager show-user <uid> -p Linger` is `yes`; `user@<uid>.service` is active with no registered
   session needed; the API and collector are active and the timers are scheduled; `GET /v1/health` is 200 from Windows;
   the next launcher run is healthy. Evidence: those outputs and the new `MainPID` values.
2. **Windows restart and logon, no terminal opened.** Expected: the API is healthy; the first launcher run (logon
   trigger or the next interval) is healthy; `runtime sync status` shows pending 0; no incident and no notification.
3. **Restart during a sync.** Start `runtime sync --all`, restart the machine or kill the process mid-run, then sync
   again. Expected: any leftover lock is reported dead and recovered, a resend is answered `replayed`, no revision is
   duplicated, and `runtime sync verify <task-dir>` exits 0.
4. **Notifications.** Create a valid `maintenance.json`, stop the unit, and wait past three runs and 30 minutes. Expected:
   one incident notification, then after starting the unit one recovery notification. Remove `maintenance.json`.

Until all four are recorded with their evidence, documentation and status lines must say they are pending.

## Search index

Status: implemented and fixture-tested, and tested against real PostgreSQL locally. **Not deployed; no live acceptance.**
The query side (`review/search`, `kordrun audit search`) is described in [Audit review](AUDIT_REVIEW.md#search-the-audit).

### Design

- **Derived, rebuildable data.** The index is not evidence. It is built from document revisions and record events that
  already exist, and it can be deleted and rebuilt at any time.
- **Two sources.**
  - *Documents:* the **redacted** text of review-visible document revisions. This is exactly the text the `document`
    operation serves, so offsets match. A revision that is not valid UTF-8 or contains a NUL byte is stored as
    `skipped` with reason `non-utf8` or `nul-byte`.
  - *Records:* the allowlisted, redacted, clipped view that `records` shows, for event types `delivery`, `outcome`,
    `follow-up` and `checkpoint`. Raw record files are not searchable, and the raw event is never stored.
- **Redaction first.** Only redacted text is stored, so a secret cannot match in any mode. Excerpts are redacted again.
- **Chunks.** Text is split into chunks of at most 8,000 UTF-16 code units. A chunk starts at a word boundary, and chunks
  overlap by at least 202 code units. A file over 2 MiB is never uploaded, so the largest indexed document is about
  270 chunks.
- **Saturated chunks are split.** PostgreSQL keeps at most 255 positions per lexeme in a `tsvector` and clamps position
  values at 16,383, so a chunk in which one word repeats that often would silently miss phrase matches. When it stores an
  item, the indexer checks the vectors it is about to write. If a word has 255 or more positions or a position reaches
  16,383, nothing of that item is written; the saturated chunks are split deterministically (about half the size plus the
  minimum overlap, with the same boundary rules; a chunk of 500 code units or fewer is not split further) and the item is
  written again in its own transaction, for at most 12 rounds. An item that is still saturated at that floor, or after the
  rounds, fails with `limit-exceeded`: a visible gap, not a silent miss.
- **Parent and piece rows.** A split chunk is stored twice, in `search_chunks` rows linked by the `role` and `parent`
  columns. The `parent` row holds the whole original chunk with every word, but at most 255 positions per word. Its
  exact-position `piece` rows (each carrying the parent's chunk number in `parent`) hold the smaller pieces. Unsplit
  chunks have role `chunk` and are stored and matched as before. A query part is checked against the rows that can answer
  it, so a split chunk answers as the original 8,000-character chunk would:
  - a term or prefix uses the parent's words;
  - a phrase uses the parent's kept positions (a genuine match; a phrase after the cutoff misses there) or exact
    positions inside one piece of that parent;
  - an OR group holds when one of its parts holds, and the query matches when every OR group holds within that
    original chunk;
  - negation (`-item`) applies across the whole item: a match in any row, parent or piece, excludes it;
  - pieces are never results on their own, and literal mode reads the parent row and ignores pieces;
  - the excerpt of a split result comes from its best-ranked piece that matches a positive query part (the parent row
    itself when none does), and `ref.after` comes from that piece's offset, so the excerpt stays an exact slice of the
    served text.
- **Tokenization does not depend on the database locale.** JavaScript normalizes the text (lower case, NFC) and builds
  the input that PostgreSQL's parser sees: letters and ASCII digits separated by single spaces. The `kordrun_search`
  configuration (a copy of `english`) stems ASCII words with English rules and keeps every other word as its exact
  lower-cased form.
- **Worker preparer.** Redaction can be slow on adversarial text (a quadratic regex), so preparation runs in one worker
  thread, one item at a time, with a time limit (default 10 s). On timeout the worker is terminated and replaced, and the
  item records `transform-timeout`. The service's event loop never runs redaction for the index.
- **Index version.** Every row carries `index_version`, and the code has one current version. Queries and coverage read
  only the current version, so after a version bump the old rows are hidden at once and are removed by `prune`. The
  current version is **2** (version 1 had no saturation splitting).

### Tables and grants

`search_items` (one status row per indexed or skipped item), `search_chunks` (the text, normalized text and two
`tsvector` columns, each with a GIN index, plus `role`, which is `chunk`, `parent` or `piece`, and `parent`, the parent's
chunk number for a piece; see "Parent and piece rows") and `search_failures` (one row per failed attempt), plus the text-search
configuration `<schema>.kordrun_search`. The app role has `SELECT` and `INSERT` only. The tables have no triggers and are
**deliberately not append-only**: the operator commands delete rows as the migrator. The evidence tables, their triggers
and their grants are unchanged. All reads join through `tasks.project_id`, so one project's key never sees another's text.

### Indexer lifecycle (no timer)

- `serve` starts an indexer with its own single-connection pool and a preparer (`--search-indexer off` creates neither).
  At startup it runs a catch-up for everything not yet indexed.
- After each new (not replayed) ingest batch the service passes the new revision and record IDs to the indexer. Kicks are
  coalesced, and a kick that arrives during an active pass is processed afterwards. If the pending set overflows
  (10,000 items), a backlog pass is run instead.
- After a transient database error (or an error that is not tied to one item, such as a failing metadata query) the
  indexer retries after 30 s, then 120 s, then 600 s. After that third retry it **stops retrying on its own**: it logs
  `search-index-retry-exhausted` once and waits for the next ingest kick or a service restart (each starts one new
  attempt). A successful pass resets the schedule.
- A catch-up gives each item at most one attempt. An item that fails is not retried until the next catch-up (a service
  restart, a pending-set overflow) or the next `search-index run`, so a failing item reaches `failed` across three
  catch-ups or runs, not within one.
- There is **no periodic timer**. The index can therefore be behind after a crash between commit and kick (fixed by
  the catch-up at the next start), after a transient error, or after a deliberate operator action (`reset`, `prune`,
  `--retry-failed`): follow those with `search-index run`. Every search response reports `backlog`, `failed`, `skipped`
  and `gaps`, so a stale index is visible and never silent.
- Each item is prepared before its transaction opens. A transaction writes the chunks first and then the status row, so
  an item is fully indexed or untouched. Conflicting inserts are ignored, so the operator command and the service indexer
  can run at the same time.
- `serve` stops the indexer and the preparer before it closes its pools.

### Operator commands

Run as the migrator role (the service itself, `serve`, runs as the app role). `--schema <name>` is accepted as for every
command. Output is one JSON document. Logs carry counts, item UUIDs and codes only.

| Command | What it does |
|---|---|
| `search-index status [--project <key>]` | Read-only. Coverage per project and source (`scope`, `indexed`, `skipped`, `failed`, `backlog`), `failures_by_code`, rows of other versions, sizes of tables, TOAST and indexes, `last_indexed_at`, `index_version` and `fingerprint` |
| `search-index run [--project <key>] [--source all\|document\|record] [--limit <n>] [--max-minutes <1..10080>] [--retry-failed] [--prepare-timeout-seconds <1..600>]` | Resumable backfill with the same worker preparer, then `ANALYZE` of the search tables. Prints `indexed`, `skipped`, `failed`, `backlog_remaining` and `seconds`. Exits 1 with `search-index-transient` when a transient database error stops the pass; run it again |
| `search-index prune` | Deletes rows of other index versions |
| `search-index reset --project <key>` or `--all` | Deletes the current version's rows for one project or for all. Exactly one of the two flags is required (exit 2 otherwise). Follow it with `run` |
| `search-index uninstall --confirm-schema <name>` | Rollback (below). The name must equal the configured schema |

```sh
node service/bin/kordrun-audit.mjs search-index status --project example
node service/bin/kordrun-audit.mjs search-index run --project example --max-minutes 30
node service/bin/kordrun-audit.mjs search-index run --retry-failed
node service/bin/kordrun-audit.mjs search-index reset --all
node service/bin/kordrun-audit.mjs search-index prune
```

### Install, upgrade and rebuild

- **Fresh installation:** `migrate` applies 0001 to 0004. Start `serve`. New records are indexed as they arrive.
- **Upgrade from schema version 2:**
  1. Make a verified backup and stop the service.
  2. `migrate --status`, then `migrate`, then `migrate --status` (nothing pending).
  3. Start the updated service. Its startup catch-up indexes the existing history in the background, or run
     `search-index run` yourself first. Compare `search-index status` with the coverage in a search response.

  Until the backfill finishes, searches work but report `complete: false` and list the missing items as `backlog`.
- **Version bump, prune and reset:** a release that changes the indexed text, the redaction rules, the record view or the
  chunking raises the index version. The new service's catch-up rebuilds it. `prune` then removes the old rows.
  `reset --project` or `--all` followed by `run` rebuilds the current version without a deployment.
- **Pre-release builds:** a database migrated by an unmerged pre-release build of migration 0003 (tests or local trials
  only) is reset with `search-index uninstall --confirm-schema <name>` and then `migrate`.
- **Failures.** Each pass uses one attempt ID, and a failed item writes one `search_failures` row per attempt. After three
  distinct attempts it is `failed` and is left out of the backlog until `run --retry-failed`. Codes:

  | Code | Cause |
  |---|---|
  | `transform-timeout` | preparation exceeded the time limit |
  | `transform-error` | preparation threw or the worker crashed |
  | `limit-exceeded` | a PostgreSQL limit (SQLSTATE class 54), or a saturated chunk that cannot be split further (see above) |
  | `timeout` | a statement timeout (57014) |
  | `db-error` | any other database error |

  Only connection-level errors (network and TLS failures), SQLSTATE classes 08, 40 and 53, and codes 57P01 to 57P03 are
  transient: they stop the pass and write **no** failure rows. Any other error tied to one item (another SQLSTATE,
  an unexpected exception) writes a failure row for that item (`db-error`, or `limit-exceeded` or `timeout` where they
  apply) and the pass continues.
- **After a PostgreSQL major upgrade or a change to a text-search dictionary,** the stored `tsvector` values may no longer
  match what the server produces for queries: run `reset --all`, then `run`. The fingerprint does not cover server
  or Unicode tables.
- **Rollback to schema 2.** Stop ingestion and the dashboard. If migration 0004 is present,
  [roll it back first](#claude-usage-upgrade-and-rollback). With the current release, run
  `search-index uninstall --confirm-schema <name>` to remove only the derived search objects and version 3 marker
  under the migration lock. Verify schema 2 before starting the older release. A later upgrade must
  reapply migrations 0003 and 0004 and the dashboard grants.

### Limits

- **Coverage.** Search covers only indexed, redacted, review-visible text. `skipped` (non-UTF-8, NUL), `failed` and
  backlog items are listed as gaps. An empty or short result is not proof that no evidence exists.
- **Chunks.** Positive terms are matched within one chunk, not across a whole document. A phrase that spans a chunk
  boundary and is longer than the roughly 200-character overlap can be missed. A literal of up to 200 characters is
  always found.
- **Repeated words and split chunks.** Terms, OR groups, prefixes and excluded words and prefixes are not narrowed by splitting. A chunk
  that would hit PostgreSQL's position limits is split, or its item fails with `limit-exceeded` and shows as a gap. Four
  approximations remain for split chunks:
  1. *Phrase length.* A phrase is found only if one occurrence fits inside a single piece (or inside the parent's kept
     positions). That is guaranteed when the occurrence spans at most about 202 characters, the same limit as at chunk
     boundaries, and it now also applies at piece boundaries. Likewise, an excluded phrase (`-"phrase"`) whose only
     occurrences no piece holds (past the parent's 255 kept positions and spanning more than about 202 characters across
     a piece cut) does not exclude the item: the result is an extra item, never a hidden one.
  2. *Long words.* A word of 256 to 2,047 characters that crosses a piece cut can be missing from the pieces. A phrase
     containing such a word can be missed. Term matching is not affected (it uses the parent), but a `-item` on such a
     word can exclude on the parent while no piece holds it. Queries are at most 200 characters, so no query word can be
     that long; a prefix that matches such a word takes its excerpt from the parent.
  3. *Ranking.* A parent is scored on its own vector with phrases loosened to their words, so split items usually rank
     below comparable unsplit chunks. The order is still deterministic.
  4. *Excerpt.* The excerpt shows one actual match. With several AND terms it may not show them together, since they can
     be up to about 8,000 characters apart.
- **Excerpts.** An excerpt is at most 320 characters and is anchored on an actual match: the first full occurrence of
  the phrase, the window of 40 words that covers the most query terms in text mode, or the literal. The match position is
  taken from PostgreSQL's stored positions and confirmed against the server, with no stemming done in JavaScript. If the
  location cannot be confirmed, the excerpt falls back to the first exact occurrence of a query word, then to the start
  of the chunk. Anchoring costs a few milliseconds per page; a page of entirely non-ASCII text is the slowest case.
- **Language.** There is no Bulgarian stemmer (PostgreSQL ships none), so Bulgarian words match by exact lower-cased form
  or with the prefix syntax `задач*`. ASCII words use English stemming and stop words.
- **Unicode.** Word classes come from the JavaScript Unicode tables and do not depend on the database locale. The one
  residual risk is a very recently assigned letter that the server's libc classifies differently.
- **Literal mode.** It is a case-insensitive substring match with a word-boundary rule: if the literal starts or ends with a
  letter or digit, the neighbouring character must not be one. `port` does not match `transport`, `port_conflict`
  matches `E_PORT_CONFLICT` but not `export_conflict`, and `review.mjs` matches `src/lib/review.mjs:42`. It needs 2 to 200
  characters with at least one letter or digit, and its `score` is `null`.
- **Time budget.** One budget of 8 s covers every statement of a request (the client limit is 10 s). When it is spent the
  answer is 503 `search-timeout`. The GIN indexes and their statistics are shared by all projects, so latency, plan shape
  and whether a timeout occurs can depend coarsely on another project's data volume. Content, counts, ranks and
  excerpts cannot.
- **Cost per request.** Each search also computes coverage and gaps for its scope, which adds a roughly constant cost to
  every request. Very common terms or prefixes scan most chunks instead of using the GIN index and are the slowest
  queries; they are bounded by the 8 s budget.
- **Counts and paging.** `total` is capped at 1,000 (`total_capped`). Paging serves results 0 to 999: `after` is 0 to 999
  with any `limit` of 1 to 40, a page that reaches the cap is shortened, `next_after` is null at the cap or when no more
  results remain, and an `after` of 1,000 or more is refused (400).
- **Not measured yet.** PostgreSQL 13 and 14 (the literal-mode patterns are about 26 KB each; only PostgreSQL 18 has been
  exercised) and the live service. Benchmark results are not recorded here.

### Benchmark reproduction

    node scripts/audit-search-bench.mjs [--scale small|representative] [--seed N] [--out FILE] [--assert]
      [--runs N] [--ingest-batches N] [--ingest-interval-ms N] [--prepare-timeout-seconds N]

The script runs against real PostgreSQL through `tests/pg-harness.mjs` (a throwaway cluster from `KORDRUN_TEST_PG_BIN` or
`PGBIN`, or a supplied development database through `KORDRUN_TEST_PG_CENTRAL_FILE` with a per-run schema, never the
`kordrun` database). The service handler and indexer run in the same process. It is not a test and is in no test list.

- `--scale` is `small` (default, a smoke run of every phase) or `representative` (the planned dataset size).
- `--seed N` makes the synthetic dataset deterministic.
- `--out FILE` is where the JSON goes. It must be **outside the repository** (exit 2 otherwise). The default is a folder
  in the system temporary directory.
- `--runs N`, `--ingest-batches N`, `--ingest-interval-ms N` and `--prepare-timeout-seconds N` override the number of runs
  per query class, the number of ingest batches, the pause between them and the preparation time limit.
- `--assert` exits 1 and names the failing metrics when the plan's checks are not met: event-loop delay during catch-up,
  ingest latency with the indexer on (during catch-up and at steady state), index use in the query plans (the GIN
  full-text index for the ordinary text queries and the literal index for the identifier query), at least one
  `transform-timeout` for the adversarial document during catch-up, and the secret check (the planted secret is not
  found in any mode and is in no stored chunk). It is meaningful only at `--scale representative`.
- Exit codes: 0 completed (or `--help`), 1 a failed `--assert` or a benchmark error, 2 invalid options, 3 PostgreSQL
  unavailable.

Results are not recorded in this document: they live in the task audit and the pull request.

## Claude usage upgrade and rollback

The service and owner dashboard share the `claude_request_usage` view. The schema owner creates
it with migration 0004 and grants the application SELECT. The dashboard uses a separate login
and the explicit column list in [dashboard-grants.sql](../service/dashboard-grants.sql).
History is read in place. There is no new collector, data copy, backfill or workflow setting.

1. Verify a restorable backup, the target database and schema, and the previous release. Stop
   ingestion and the dashboard for the upgrade. Stage matching service and tools sources.
2. As the migration operator, use `node service/bin/kordrun-audit.mjs` with the existing
   private settings. Run `migrate --status`, inspect checksums and pending versions, then
   `migrate` and `migrate --status`. Require versions 1 through 4 with no drift or pending work.
3. For an owner dashboard, have the schema owner reapply the
   [rendered grants](DASHBOARD.md#one-time-deployment-after-approval) in one transaction.
   Keep the exact privilege check enabled. Start the matching binaries and check service health,
   project access and a task report against its download. Existing clients can ignore new fields.
4. To return to schema 3, stop both processes. Check for an intact migration history through
   0004 only with the current release. As schema owner, copy
   [rollback-claude-usage.sql](../service/rollback-claude-usage.sql), replace every `{{schema}}`
   with the double-quoted schema identifier, inspect and run against the verified target with
   `psql -X -v ON_ERROR_STOP=1 -1 -f <rendered-file>`. Under the migration lock it drops only
   the view (including its grants) and removes the version 4 marker. No evidence is deleted.
   Check the previous release's `migrate --status` and dashboard grants before restarting it.
   Older services refuse unknown migrations. The search uninstall command also refuses versions
   above 3. Use its separate procedure only for a further downgrade. Reapply the migration and
   dashboard grants on a later upgrade.

## Retention, backup and deployment (not delivered)

See the [owner dashboard guide](DASHBOARD.md) for private HTTPS hosting on Lenovo, least-privilege
grants and rollback. Claude analytics require the projection above. No live deployment is included.

Hosting, production TLS certificates, backups with restore tests, retention, monitoring and upgrade procedures are
roadmap step 15. `serve` itself runs in the foreground. Running it as a machine service is deployment, not part of the shipped
package: the repository ships only a restart drop-in ([Service startup and recovery](#service-startup-and-recovery)),
and the owner installs the user unit and the scheduled tasks. The database's operator must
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
