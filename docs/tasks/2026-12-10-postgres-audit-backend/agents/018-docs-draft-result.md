# D018 proposed documentation patch (DRAFT, nothing edited)

Everything below was checked against the working tree at S1 (`service/**`, `tools/workflow/audit-central-config.mjs`, `audit-sync.mjs`, `project-config.v3.schema.json`, `tests/pg-harness.mjs`, `scripts/test-shards.mjs`, `.github/workflows/workflow-tools.yml`). The brief's full list is covered except `docs/WORKFLOW_AUDIT_RECORDS.md`, where I propose no change (see the end).

Project skills: none were listed in the brief, so none applied.

Patch format: "NEW FILE" gives full content. "REPLACE" gives an exact old string and its new string. "INSERT" gives an anchor and the text to insert.

---

## 1. NEW FILE `docs/AUDIT_BACKEND.md`

~~~~markdown
# Central audit backend (roadmap steps 11 and 12)

Status: implemented for **new records** of projects that opt in. It is fixture-tested and tested against real
PostgreSQL on WSL; hosted CI results are reported in the pull request. There is **no live pilot acceptance**: nothing has
been run against the `kordrun` database, no live Claude slash command has written under the sync store, and the
pilot (roadmap step 10) and the import of existing history (step 13) are not delivered. Repository task audits remain
the default and are unchanged for projects that do not opt in.

## What it does

An opted-in project keeps its detailed task audit (prompts, plans, decisions, agent handoffs, evidence, records,
outcomes) in a machine-local **sync store** outside the checkout. A bounded, never-blocking synchronization uploads it
to a small private **audit service**, which writes it into PostgreSQL as append-only evidence. The checkout holds at most
one optional summary file per task. An unavailable service never fails a command: records stay in the store and upload
later.

## Architecture and trust boundary

- `service/` is a **separate private package** (`service/package.json`, `private: true`, no lifecycle scripts) with `pg`
  pinned exactly and a lockfile. Install it with `npm ci --ignore-scripts --prefix service`. It is **not part of the root
  package, the release tarball or the plugin artifact**, which have no dependencies and contain no `service/` path or
  `pg` import. Only `service/lib/db.mjs` imports `pg`; the test harness loads it by a computed path.
- The service imports only two dependency-free root modules: `tools/workflow/audit-hash.mjs` (hashes, path rules) and
  `tools/workflow/audit-central-config.mjs` (settings).
- Local clients (the runtime) never hold database credentials. They hold a per-project **API credential** and send
  authenticated batches over HTTP(S). The service holds the database passwords.
- `pg` falls back to `PG*` environment variables and to a pgpass file. The service binary, the pool factory and the test
  harness therefore remove every `/^PG/i` variable first and always supply an explicit password.
- Logs and command output never contain the database host, port, user, name, passwords, password-file or
  credential-file paths, or credential secrets. Errors are mapped to codes.

The collector (`machine-local.mjs`, `agent-audit.mjs` and the other collector app files) and the v1 `machine.json` are
**unchanged**. The central settings live in a separate file (below).

## Database: schema and roles

- Migration `service/migrations/0001_audit_store.sql` is a template with `{{schema}}` and `{{app_role}}` substituted as quoted
  identifiers. Its checksum (`sha256-utf8-lf-v1`) covers the template. It requires PostgreSQL 13 or later. The default
  schema is `kordrun_audit`. See the file for the complete table list; it includes projects, API credentials and
  revocations, machines, ingestion batches and tasks.
- The **migrator** role owns every object. The **app** role gets `USAGE` on the schema, `SELECT` everywhere and `INSERT` on
  ingestion tables only: no UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER or CREATE.
- Triggers make every data table append-only, **for the migrator too** (`P0001`). Corrections are new rows or revisions.
- The migration lock key is derived from the schema name, so migrations into different schemas do not block each other.
- `migrate --status` is read-only and prints `role_checks`, each `pass` or `fail` with a label only:
  `server-version`, `connection-encrypted`, `migrator-create-database`, `app-role-exists`, `app-not-superuser`,
  `app-can-connect`, `app-no-create-database`, `app-no-create-schema`, `app-not-member-of-migrator`,
  `app-no-create-public`.
- **PostgreSQL 13 and 14:** `PUBLIC` has `CREATE` on schema `public` by default, which fails `app-no-create-public`.
  As the owner of schema `public`, in the target database (`kordrun_dev` for development, `kordrun` for the pilot), run:

      REVOKE CREATE ON SCHEMA public FROM PUBLIC;

  The service also refuses to start for a superuser app role, drifted schema or CREATE rights (exit 3).

## Central settings file: `audit-central.json`

Separate from `machine.json` (which is unchanged). Contract: [WORKFLOW_CONFIG_CONTRACT.md section 19](WORKFLOW_CONFIG_CONTRACT.md#19-central-audit-settings-audit-centraljson).

- Location: `KORDRUN_AUDIT_CENTRAL_FILE` (absolute) if set, otherwise `%APPDATA%\Kordrun\audit-central.json` on Windows or
  `$XDG_CONFIG_HOME/kordrun/audit-central.json` (default `~/.config/kordrun/`). Under the isolated-trial guard
  (`KORDRUN_REQUIRE_OVERRIDES` or `DAYFLOW_REQUIRE_OVERRIDES`) the default location is ignored.
- It must be strict JSON, at most 64 KiB, a regular file (not a link) **outside every Git repository**. Unknown keys and
  `null` are errors (`ERR_KORDRUN_AUDIT_CENTRAL_INVALID`, naming keys and labels, never values). An absent file is not an error.
- Password files: an absolute path to a regular file (not a link), at most 4 KiB, outside every Git repository, UTF-8,
  mode 0600 on POSIX (group or other bits are refused). The secret is the file content without one trailing newline and
  must not be empty. Never put a password in the settings file.

Template with placeholders (replace every `<...>`):

      {
        "schema_version": 1,
        "sync_dir": "<absolute directory>",
        "credential_dir": "<absolute directory>",
        "service_url": "https://<service-host>:4330",
        "ca_file": "<absolute path, only for a private CA>",
        "service":  { "listen_host": "127.0.0.1", "listen_port": 4330,
                      "tls_cert_file": "<absolute path>", "tls_key_file": "<absolute path>" },
        "database": { "host": "<db-host>", "port": 5432, "name": "<database>", "schema": "kordrun_audit",
                      "sslmode": "verify-full", "ca_file": "<absolute path, private CA only>",
                      "app_user": "<app role>", "app_password_file": "<absolute path>",
                      "migrator_user": "<migrator role>", "migrator_password_file": "<absolute path>" }
      }

Every key except `schema_version` is optional. `sslmode` is `verify-full` (default), `require` or `disable`; `disable` with a
non-loopback database host starts but warns `database-connection-unencrypted`. `sync_dir` precedence is
`KORDRUN_AUDIT_SYNC_HOME`, then the file, then `%LOCALAPPDATA%\Kordrun\audit-sync` or `$XDG_DATA_HOME/kordrun/audit-sync`.
`credential_dir` is the file value, then `%APPDATA%\Kordrun\credentials` or `$XDG_CONFIG_HOME/kordrun/credentials`.

## Development database (owner setup)

Real-PostgreSQL tests can run against a development database named `kordrun_dev`, never `kordrun`.

1. Create the migrator and app roles and `kordrun_dev`. The migrator needs `CREATE` on the database (it creates and drops
   per-file `kordrun_test_<hex>` schemas): `GRANT CREATE ON DATABASE kordrun_dev TO kordrun_migrator;` The app role needs
   `CONNECT`.
2. On PostgreSQL 13 or 14 run the `public` schema `REVOKE` above in `kordrun_dev`.
3. Write a development settings file separate from the real one, for example
   `%APPDATA%\Kordrun\audit-central.kordrun-dev.json` (WSL: `~/.config/kordrun/audit-central.kordrun-dev.json`), holding
   only `schema_version` and `database` (`host`, `port`, `name: "kordrun_dev"`, `sslmode`, `ca_file` for a private CA,
   both users and both password files at mode 0600, outside any repository).
4. Run `npm ci --ignore-scripts --prefix service` once per host.

The harness refuses the name `kordrun` before connecting, asserts `current_database()` after connecting, and checks
preconditions (including that the app role cannot CREATE in schema `public`) with messages naming the fix.

## Running the tests

- Without PostgreSQL: `node --test tests/audit-service-unit.test.mjs tests/audit-config.test.mjs tests/audit-invariants.test.mjs tests/audit-sync.test.mjs tests/audit-optout.test.mjs`. The service's unit test and the invariant scans need no database.
- Real PostgreSQL files: `tests/audit-schema.test.mjs`, `tests/audit-service.test.mjs`, `tests/audit-e2e-feature.test.mjs`,
  `tests/audit-e2e-bug.test.mjs`. They skip with a reason when no server is available, and **fail** under
  `KORDRUN_TEST_PG=require`.
- **Supplied mode:** `KORDRUN_TEST_PG_CENTRAL_FILE=<absolute dev file>` selects your server. Each test file creates and always
  drops its own `kordrun_test_<hex>` schema; nothing else in the database is touched.

      KORDRUN_TEST_PG=require KORDRUN_TEST_PG_CENTRAL_FILE=<dev file> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-e2e-feature.test.mjs tests/audit-e2e-bug.test.mjs

- **Cluster mode** (no supplied file): the harness creates a throwaway cluster from server binaries found through
  `KORDRUN_TEST_PG_BIN`, `PGBIN` or `/usr/lib/postgresql/*/bin` (needs `initdb`). It uses scram authentication, `127.0.0.1`
  and no Unix socket, and deletes the cluster afterwards.
- WSL without sudo: extract the server packages into user space instead of installing them. For example
  `apt-get download postgresql-18 liburing2`, `dpkg -x` each into a temporary root, then set `LD_LIBRARY_PATH` to
  `<root>/usr/lib/x86_64-linux-gnu` and `KORDRUN_TEST_PG_BIN` to `<root>/usr/lib/postgresql/18/bin`. The coordinator's
  record of this recipe is in the task evidence (`docs/tasks/2026-12-10-postgres-audit-backend/evidence/001-local-postgres-setup.md`).
  The temporary root is lost when `/tmp` is cleared.
- Hosted CI runs the four real-PostgreSQL files in cluster mode with `KORDRUN_TEST_PG=require` ([CI.md](CI.md)).

## Service commands (`node service/bin/kordrun-audit.mjs`)

Exit codes: 0 ok, 1 refused or failed, 2 usage, 3 precondition (settings, schema drift, roles). stdout is one JSON
document; stderr carries JSON-line logs. `--schema <name>` is accepted by every command.

- `migrate --status` is read-only. `migrate` applies pending migrations as the migrator role and verifies checksums.
- `credential issue --project <key> --label <text> --out <absolute file> [--repository <owner/name>]` creates the project
  row if needed and a credential. The token (`kordrun-ak1.<key id>.<secret>`) is written only to the `--out` file: created
  exclusively, mode 0600, outside every Git repository, never overwritten, and never printed. Only a hash of the secret is
  stored. `credential revoke --key-id <id> --reason <text>` appends a revocation. `credential list --project <key>` shows key
  IDs, labels and dates.
- The runtime reads its credential from `<credential_dir>/<project id>.json` (a JSON document of kind
  `kordrun-audit-credential`), under the password-file rules. Put or copy the issued file there with mode 0600.
- `serve [--listen-host <h>] [--listen-port <n>]` runs in the foreground as the app role (default `127.0.0.1:4330`) and
  prints one `listening` line. Routes: `GET /v1/health` and, under `/v1/projects/{project}/`, `tasks` (GET, POST),
  `batches` (POST), `tasks/{audit_id}` (resume index), `.../records`, `.../documents`, `.../documents/{path}`,
  `.../report` and `.../export`. A credential works for its own project only (403 for another project, 404 for another
  project's task).
- **Bind and TLS policy:** a loopback listen address may run without TLS. A non-loopback address requires both
  `tls_cert_file` and `tls_key_file` (exit 3 `tls-required`); one without the other is `tls-incomplete`. Clients use
  `service_url` and, for a private CA, `ca_file`. WSL2 networking: a service bound to `127.0.0.1` inside a distribution is
  reachable from that distribution. Reaching it from Windows or another host depends on the WSL2 networking mode, and a
  non-loopback address needs TLS.

## Opt a project in

In the project's committed `kordrun.config.json` use `"schema_version": 3` and add

      "audit": { "storage": "central", "summary": true }

`storage` is `repository` (default) or `central`; `summary` (default false) enables the single repository summary
`<tasks.root>/<task-id>.md`. Version 1 and 2 files are unchanged. The machine also needs a valid `audit-central.json`
with `service_url` (and a credential file for the project) for upload; capture and local work do not depend on the service.

For an opted-in task the runtime keeps task files, locks, bindings and scratch under
`<sync_dir>/projects/<project id>/` and creates no `.kordrun/` or task folder in the checkout. Commands keep working with
the service down; automatic sync is bounded (about 2 s connect and 10 s total) and never fails the command, an explicit
`runtime sync` allows about 5 s and 120 s.

## Verify local capture and upload

- `runtime sync <task-dir>` uploads one task now; `runtime sync --all` all tasks of the project.
- `runtime sync status` (no network) lists, per task, pending documents and requests, outbox batches, blocked files, the
  last success, the last error code and any rejection.
- `runtime sync verify <task-dir>` compares local document hashes with the service's index. Exit 0 complete, 1 missing,
  mismatched or blocked content, 3 service unavailable.
- `runtime summary <task-dir> [--write]` renders (or writes) the one-file summary. Records are authoritative.
- `kordrun status` shows an audit sync section only when the central settings file or a sync store exists; otherwise its
  output is unchanged.

Behavior to know:

- A document is pending when its current content hash differs from the latest acknowledged hash for that path, so an
  A to B to A change creates a third revision. Requests (telemetry rows from bound sessions) are pending until acknowledged.
- Each upload is a batch (at most 200 documents, 5000 requests, 16 MiB) written to an outbox first and resent verbatim
  after a crash; the service replays the stored result. A permanent 4xx moves the batch to `rejected/` and stops automatic
  sync for the task until an explicit `runtime sync`.
- **Blocked oversize files:** a file over 2 MiB is never uploaded. It is listed as blocked in `sync status` and fails
  `sync verify` (exit 1).
- The generated views `status.md` and `agents/execution.md` are captured only as they were at sync time. Records are
  authoritative; intermediate view states are not guaranteed to be retrievable.
- **No search until step 14.** Retrieval is exact: resume index, records, documents with hashes, report and export.
- **No cross-machine resume until step 13.** A task that is not in the local store cannot be resumed; the runtime refuses
  and does not download it.
- The legacy `start-task` CLI refuses opted-in projects; use `runtime start`.

## Retention, backup and deployment (not delivered)

Hosting, TLS certificates in production, backups with restore tests, retention, monitoring and upgrade procedures are
roadmap step 15. The service runs in the foreground only; no machine service is installed. The database must be backed up
by its operator. The sync store is the only copy of un-uploaded records on a machine; do not delete it while
`sync status` shows pending items.

## Pilot migration sequence (owner action, not yet run)

1. In a checkout at the merged `main` commit: `npm ci --ignore-scripts --prefix service`
2. Create `%APPDATA%\Kordrun\audit-central.json` (POSIX `$XDG_CONFIG_HOME/kordrun/audit-central.json`) with
   `schema_version` 1 and a `database` section holding `"name": "kordrun"`, the two users and the absolute password file
   paths. Leave `machine.json` unchanged.
3. `node service/bin/kordrun-audit.mjs migrate --status`. Every `role_checks` entry must pass; apply the documented
   `REVOKE` if `app-no-create-public` fails.
4. `node service/bin/kordrun-audit.mjs migrate`
5. `node service/bin/kordrun-audit.mjs migrate --status` (nothing pending)
~~~~

---

## 2. `docs/WORKFLOW_PLATFORM_ROADMAP.md`

**2a. REPLACE** the first line of the status paragraph, `Updated: 2026-12-08.` → `Updated: 2026-12-10.`

**2b. INSERT** at the end of line 4 (after `npm publication is not planned.`):

> ` Steps 11 and 12 (task 2026-12-10-postgres-audit-backend) are implemented for new records of projects that opt in with configuration version 3 `audit.storage: central`: a private `service/` package (not shipped), PostgreSQL migrations and roles, a local-first sync store with `runtime sync` and `runtime summary`, and role-checked migration. They are fixture-tested and real-PostgreSQL-tested locally on WSL; hosted CI is reported in the pull request; live pilot acceptance is pending ([AUDIT_BACKEND.md](AUDIT_BACKEND.md), step 11/12 checklist). The agreed execution order is steps 11, 12, 10, 13; step numbers are unchanged. The pilot (step 10) and the history import and cross-machine resume (step 13) are not delivered.`

**2c. REPLACE** the closing paragraph of "Audit storage decision":

Old: `This is the approved target, not current runtime behavior. The existing workflows still write repository task folders. Steps 11–13 must migrate the storage contract, runtime, skills, reporting and recovery together before those folders are removed. Extraction and packaging remain ahead of PostgreSQL integration; existing step numbers are preserved.`

New:
> `Steps 11 and 12 now deliver this target for new records of projects that opt in (configuration version 3 `audit.storage: central`), without live acceptance; see [AUDIT_BACKEND.md](AUDIT_BACKEND.md). Search (step 14) is not delivered, and projects that do not opt in still write repository task folders. Existing history is not imported and a task cannot be resumed on another machine until step 13, and the repository task folders stay until the step 13 completeness, integrity and restore checks pass. Extraction and packaging came ahead of PostgreSQL integration; existing step numbers are preserved.`

**2d. MOVE and ADD.** Cut the list items `10.`, `11.`, `12.` and `13.` (current lines 193-207) out of the numbered list. After item `9.` (its last bullet "Migration belongs to step 10."), insert the following block. Each bold-led paragraph keeps the original item's body text unchanged, moved verbatim, except for the added "Status" sentences shown. Item `14.` then follows as a new list starting at `14.` (its text is unchanged).

~~~~markdown
### Central audit and pilot — execution order agreed 2026-12-10

The owner agreed to build the central store and offline synchronization before the pilot, so the pilot uses the real
backend. Step numbers are unchanged; the work runs in the order 11, 12, 10, 13.

**Step 11. Design the central audit database and ownership rules.** [original item 11 body, unchanged] *Status
(2026-12-10):* the store, roles, append-only enforcement, credentials and retrieval design are implemented in
[AUDIT_BACKEND.md](AUDIT_BACKEND.md) for new records. Search, the export and backup/retention rules beyond the service export
are not delivered (steps 14 and 15).

**Step 12. Build the central ingestion service and PostgreSQL storage.** [original item 12 body, unchanged] *Status
(2026-12-10):* the authenticated service, migrations, validation, replay, project separation, the local-first sync store
and the opted-in runtime and skills are implemented; see the checklist below. Hosting and operation stay in step 15.

**Step 10. Pilot the package in Dayflow and one different project.** [original item 10 body, unchanged] It now includes
migrating the `kordrun` project onto the central backend with the pilot sequence in [AUDIT_BACKEND.md](AUDIT_BACKEND.md#pilot-migration-sequence-owner-action-not-yet-run). Not delivered.

**Step 13. Add reliable synchronization and migrate existing history.** [original item 13 body, unchanged] Not
delivered. Offline capture and upload of new records are step 12; step 13 adds the import of existing history, reconciliation, a
verified backup and cross-machine resume.
~~~~

**2e. INSERT** after the block of item 12's section (i.e. after the moved step 12 paragraph, before Step 10), a checklist:

~~~~markdown
**Steps 11 and 12 checklist.** Status values: `delivered (fixture-tested)`, `delivered (real-PostgreSQL-tested locally)`, `pending: <exact gate>`. Real PostgreSQL means the four real-PostgreSQL test files ran against a server on WSL (a throwaway cluster); there is no live acceptance. Evidence is in the [task directory](tasks/2026-12-10-postgres-audit-backend/). Fixture rows assume the named tests pass at the snapshot; the coordinator confirms them against `npm run check`.

| # | Open item | Implementation | Acceptance check | Fixture / live | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Config version 3 `audit` section; versions 1 and 2 unchanged | `project-config.v3.schema.json`, `config-loader.mjs` | `tests/audit-config.test.mjs` | Fixture | delivered (fixture-tested) |
| 2 | `audit-central.json`: location, precedence, test guard, password-file rules | `audit-central-config.mjs` | `tests/audit-config.test.mjs` | Fixture | delivered (fixture-tested) |
| 3 | Collector and `machine.json` unchanged | Collector app files byte-identical to main `77db725` | `tests/audit-invariants.test.mjs` | Fixture | delivered (fixture-tested) |
| 4 | Private service package, pinned `pg`, not shipped | `service/**`, `package.json`, `scripts/plugin-package.mjs` | `tests/package.test.mjs`, `tests/release.test.mjs`, `tests/audit-invariants.test.mjs` | Fixture | delivered (fixture-tested) |
| 5 | Schema, roles, append-only triggers, `role_checks`, migrate and credentials | `service/migrations/0001_audit_store.sql`, `service/lib/migrate.mjs`, `credentials.mjs` | `tests/audit-schema.test.mjs`, `tests/audit-service-unit.test.mjs` | Real PostgreSQL on WSL (cluster mode) | delivered (real-PostgreSQL-tested locally) |
| 6 | Authenticated ingestion, replay, revisions, project boundaries, retrieval, bind/TLS policy | `service/lib/service.mjs`, `ingest.mjs`, `queries.mjs` | `tests/audit-service.test.mjs` | Real PostgreSQL on WSL | delivered (real-PostgreSQL-tested locally) |
| 7 | Isolation from `PG*` environment variables and pgpass | `service/lib/pg-config.mjs`, `db.mjs` | `tests/audit-service-unit.test.mjs`, `tests/audit-service.test.mjs` | Real PostgreSQL on WSL | delivered (real-PostgreSQL-tested locally) |
| 8 | Task-file abstraction: no task file access in the checkout for opted-in tasks | `task-files.mjs`, `plugin-runtime.mjs`, `task-record.mjs`, `start-task.mjs`, `audit-report.mjs` | Source scan and clean-repository checks in `tests/audit-invariants.test.mjs`, `tests/audit-e2e-*.test.mjs` | Fixture and real PostgreSQL on WSL | delivered (real-PostgreSQL-tested locally) |
| 9 | Local-first sync: outbox, acks, crash recovery, blocked files, status and verify | `audit-sync.mjs` | `tests/audit-sync.test.mjs`, `tests/audit-e2e-feature.test.mjs` | Fixture (fake service) and real PostgreSQL on WSL | delivered (real-PostgreSQL-tested locally) |
| 10 | Opted-in feature and bug flows through every entry point's runtime commands; hook capture | skills, `plugin-runtime.mjs` | `tests/audit-e2e-feature.test.mjs`, `tests/audit-e2e-bug.test.mjs` | Real PostgreSQL on WSL; slash commands not run | delivered (real-PostgreSQL-tested locally); live slash commands and Claude permission prompts for writes under the sync store: pending: pilot |
| 11 | Non-opted-in projects and `kordrun status` unchanged | opt-out paths | `tests/audit-optout.test.mjs` | Fixture | delivered (fixture-tested) |
| 12 | Test data safety: never the `kordrun` database; per-file schemas dropped | `tests/pg-harness.mjs` | `tests/audit-schema.test.mjs` and the others | Real PostgreSQL on WSL | delivered (real-PostgreSQL-tested locally) |
| 13 | Docs | AUDIT_BACKEND, USER_WORKFLOWS, CONTRACT sections 18 and 19, CI, this checklist | Documentation review | Review | pending: independent documentation review |
| 14 | Windows real-PostgreSQL results and hosted CI on the final head | Shards 2-4 and the Linux job in `workflow-tools.yml` | Required Linux and Windows checks | Hosted: reported in the pull request | pending: required Linux and Windows checks on the final PR head (reported in the pull request) |
| 15 | Live pilot against `kordrun` | Pilot sequence in AUDIT_BACKEND | Migration and a real task through the service | Not run | pending: step 10 |
~~~~

**2f. REPLACE** in the Step 5 "Not delivered" paragraph (line 71): `the second-project pilot (step 10) and PostgreSQL (steps 11-13).` → `the second-project pilot (step 10) and the step 13 history import (steps 11-12 are delivered for new records, see their checklist).`

---

## 3. README.md (line 17), AGENTS.md (line 20), CLAUDE.md

**README REPLACE:** `the second-project pilot (step 10) and PostgreSQL (steps 11-13) remain unimplemented in their later roadmap stages.` →
`the second-project pilot (step 10) and the step 13 history import and cross-machine resume remain unimplemented in their later roadmap stages. Central audit storage for new records (roadmap steps 11-12) is delivered for projects that opt in with configuration version 3 \`audit.storage: central\`: a private \`service/\` package with a pinned \`pg\` (not part of the shipped root package, release tarball or plugin artifact), PostgreSQL migrations with append-only evidence, a local-first sync store and \`runtime sync\`/\`summary\` commands ([AUDIT_BACKEND.md](docs/AUDIT_BACKEND.md)). It is fixture-tested and real-PostgreSQL-tested locally on WSL, without live acceptance; hosted CI results are reported in the pull request. Real-PostgreSQL tests use disposable clusters or per-run schemas in a development database, never \`kordrun\`.`

**README ALSO REPLACE** `The package has no npm dependencies.` → `The root package has no npm dependencies; the private \`service/\` package has one (\`pg\`) and is installed with \`npm ci --ignore-scripts --prefix service\` only for the real-PostgreSQL tests and the audit service.`

**AGENTS.md REPLACE:** `The migration and pilot (step 10), PostgreSQL (steps 11-13) and npm publication (not planned) are not delivered.` →
`PostgreSQL audit storage (steps 11-12) is delivered for new records of projects that opt in (configuration version 3 \`audit.storage: central\`, [AUDIT_BACKEND.md](docs/AUDIT_BACKEND.md)): fixture-tested and real-PostgreSQL-tested locally on WSL, with no live acceptance and hosted CI results in the pull request. The service package \`service/\` is private and is not part of the shipped package. Tests may use disposable clusters or per-run schemas in the development database; never connect tests to the \`kordrun\` database. The pilot (step 10), the history import and cross-machine resume (step 13) and npm publication (not planned) are not delivered.`

**CLAUDE.md REPLACE:** `The migration (step 10), PostgreSQL (steps 11-13) and npm publication (not planned) are not delivered.` →
`PostgreSQL audit storage (steps 11-12) is delivered for new records of projects that opt in (configuration version 3 \`audit.storage: central\`; docs/AUDIT_BACKEND.md): fixture-tested and real-PostgreSQL-tested locally on WSL, with no live acceptance and hosted CI results in the pull request. The \`service/\` package is private and not part of the shipped package; tests use disposable clusters or per-run schemas in the development database, never \`kordrun\`. The migration and pilot (step 10), the history import and cross-machine resume (step 13) and npm publication (not planned) are not delivered.`

---

## 4. `docs/USER_WORKFLOWS.md`

**4a. INSERT** before `## Audit and telemetry`:

~~~~markdown
## Central audit storage (opt-in, steps 11-12)

By default a project keeps its task audit in the repository. A project can opt in by setting `"schema_version": 3` and
`"audit": { "storage": "central", "summary": true }` in its committed `kordrun.config.json`. Tasks then keep every task
file in the local sync store under `<sync_dir>/projects/<project id>/` (not in the checkout), and upload it to the
audit service when one is configured. Setup, the central settings file, credentials and the service are in
[AUDIT_BACKEND.md](AUDIT_BACKEND.md). It is fixture-tested and real-PostgreSQL-tested locally, with no live Claude or
pilot acceptance.

Use `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` as usual; the skills read `audit.storage` and `audit.audit_dir`
from the start and resume output and write under the store. The legacy `start-task` CLI refuses opted-in projects.

- `runtime sync <task-dir>` or `runtime sync --all` uploads now. Automatic sync is bounded and never fails a command.
- `runtime sync status` shows pending documents and requests, outbox batches, blocked files and rejections without
  contacting the service. `runtime sync verify <task-dir>` compares hashes with the service (exit 1 when incomplete).
- `runtime summary <task-dir> [--write]` renders the one optional repository file, `<tasks.root>/<task-id>.md`; commit
  only that file. Do not commit audit-only changes.
- `kordrun status` adds an audit sync section only when central settings or a sync store exist.
- Files over 2 MiB are blocked, not uploaded. There is no search before step 14 and no resume of a task on another
  machine before step 13.
~~~~

**4b. REPLACE** `Prompts, actual answers, plans, decisions, exact worker handoffs/results and verification stay under
the consuming repository's task directory (\`docs/tasks/<id>/\`, or \`<tasks.root>/<id>/\`).` → same text plus ` For a project that opted in to central audit storage they stay in the local sync store instead ([above](#central-audit-storage-opt-in-steps-11-12)).`

---

## 5. `docs/AGENT_AUDIT.md`

**INSERT** a new subsection at the end of "### Limits" (or before "### Manual validation and remaining coverage"):

~~~~markdown
### Central audit upload (steps 11-12)

The collector, its stores and the machine-local file `machine.json` are unchanged by the central audit backend. For
an opted-in task the runtime reads (never writes) the user collector store's events for the task's bound sessions, plus
hook events it captured itself under the sync store's `capture/` folder when no collector store knows the project, and
uploads them as request rows with the task's documents. Absent token fields stay unknown. Paths and transcript locations are
dropped from the stored raw fields. The collector service is not installed or changed, and uploads are not a collector
function. See [AUDIT_BACKEND.md](AUDIT_BACKEND.md).
~~~~

---

## 6. `docs/WORKFLOW_CONFIG_CONTRACT.md`

Section 5 is unchanged. **INSERT** after section 17 (end of file):

~~~~markdown

## 18. Schema version 3: audit storage

Delivered by task `2026-12-10-postgres-audit-backend`; fixture-tested and real-PostgreSQL-tested locally, without live acceptance. Version 3 is version 2 plus an optional `audit` object, defined by `workflow-config/project-config.v3.schema.json`; versions 1 and 2 keep their schemas and are unchanged.

    "audit": { "storage": "central", "summary": true }

- `storage`: `repository` (default) keeps today's task folders under `tasks.root`; `central` keeps the detailed task audit in the machine-local sync store and uploads it to the central audit service ([AUDIT_BACKEND.md](AUDIT_BACKEND.md)).
- `summary`: boolean, default `false`; writes one `<tasks.root>/<task-id>.md` per task (central storage only).
- Unknown keys inside `audit` are errors (`additionalProperties: false`). The runtime treats a project as opted in only when the committed file declares `schema_version` 3 and `audit.storage` `central`.

## 19. Central audit settings (`audit-central.json`)

A machine-local user file, separate from the machine-local file of section 5 (`machine.json` is unchanged) and not part of any project layer. Resolved by `tools/workflow/audit-central-config.mjs`.

- Location: `KORDRUN_AUDIT_CENTRAL_FILE` (absolute), otherwise `%APPDATA%\Kordrun\audit-central.json` or `$XDG_CONFIG_HOME/kordrun/audit-central.json` (default `~/.config/kordrun/`). Under `KORDRUN_REQUIRE_OVERRIDES` or `DAYFLOW_REQUIRE_OVERRIDES` the default location is ignored.
- Rules: strict UTF-8 JSON without duplicate keys, at most 64 KiB, a regular file (not a link) outside every Git repository, `schema_version` 1, unknown keys and `null` are errors (`ERR_KORDRUN_AUDIT_CENTRAL_INVALID`; diagnostics name keys and labels, never values). An absent file is not an error.
- Keys (all optional): `sync_dir`, `credential_dir`, `service_url` (http or https, no credentials, query or fragment), `ca_file`; `service` (`listen_host`, `listen_port`, `tls_cert_file`, `tls_key_file`); `database` (`host`, `port`, `name`, `schema`, `sslmode` of `verify-full`, `require` or `disable`, `ca_file`, `app_user`, `app_password_file`, `migrator_user`, `migrator_password_file`). Paths are absolute native paths. Passwords are never inline; password and credential files follow the rules in [AUDIT_BACKEND.md](AUDIT_BACKEND.md#central-settings-file-audit-centraljson) (regular file, at most 4 KiB, outside every repository, mode 0600 on POSIX).
- Precedence: `sync_dir` is `KORDRUN_AUDIT_SYNC_HOME`, then the file, then the default; `credential_dir` is the file, then the default; `database.schema`, `service.listen_host` and `service.listen_port` accept a flag, then the file, then the default (`kordrun_audit`, `127.0.0.1`, 4330; `database.port` 5432, `sslmode` `verify-full`). Under the test guard path defaults do not apply.
~~~~

---

## 7. `docs/CONFIG_LOADER.md`

**7a. INSERT** after the `start-task.mjs` bullet in "Consumed by the plugin runtime":
> `- Configuration version 3 is read only for documents that declare \`schema_version\` 3 (schema \`project-config.v3.schema.json\`); it adds \`audit.storage\` and \`audit.summary\` ([contract section 18](WORKFLOW_CONFIG_CONTRACT.md#18-schema-version-3-audit-storage)). The loader does not read \`audit-central.json\`; that file is resolved by \`tools/workflow/audit-central-config.mjs\` ([contract section 19](WORKFLOW_CONFIG_CONTRACT.md#19-central-audit-settings-audit-centraljson)). Fixture-tested; see [AUDIT_BACKEND.md](AUDIT_BACKEND.md).`

**7b. INSERT** into "Not delivered": `- Central audit storage beyond new records: importing existing history and cross-machine resume (step 13), search (step 14) and hosting and operation (step 15). See [AUDIT_BACKEND.md](AUDIT_BACKEND.md).`

---

## 8. `docs/CI.md`

**INSERT** after the "Workflow tooling checks (Windows)" bullet in "Job layout":

~~~~markdown
- **Real PostgreSQL files.** Four test files need a PostgreSQL server and the private service package:
  `tests/audit-schema.test.mjs`, `tests/audit-service.test.mjs`, `tests/audit-e2e-feature.test.mjs` and
  `tests/audit-e2e-bug.test.mjs` (`SERVICE_FILES` in `scripts/test-shards.mjs`). `KORDRUN_TEST_PG: require` is set in
  both required jobs, so a missing server or service dependency fails them instead of skipping. The Linux job runs
  `npm ci --ignore-scripts --prefix service`, finds the newest `/usr/lib/postgresql/*/bin` with `initdb` and exports it as
  `KORDRUN_TEST_PG_BIN`. Windows shards 2, 3 and 4 run the same `npm ci` and take the binaries from the runner's `PGBIN`
  (`initdb.exe` must exist). Shard 1 holds none of these files and skips both steps; `scripts/test-shards.mjs check` fails
  when a service file is assigned to shard 1. The harness starts a throwaway cluster per run (cluster mode). The Linux
  job's timeout is 40 minutes; the Windows shard timeout stays 15 minutes. Per-shard times are re-measured after the
  first hosted run and the assignment rebalanced; the local estimates are not CI results. Hosted results are reported in the
  pull request, and Windows real-PostgreSQL results exist only from the hosted shards.
~~~~

---

## 9. `docs/WORKFLOW_AUDIT_RECORDS.md`

No change proposed. It describes record shapes and views and does not describe storage location. If the owner wants a pointer, add under "Generated views and recovery": `For a project that opted in to central audit storage, views are captured only as they were at sync time; see [AUDIT_BACKEND.md](AUDIT_BACKEND.md).`

---

## Claims I could not verify

1. That the final test runs passed. I did not run anything. "real-PostgreSQL-tested locally on WSL" follows your brief, and only `evidence/001` and the existence of `evidence/002` support it. The coordinator should confirm against the last real-PostgreSQL run before the roadmap rows 5-10 and 12 are kept.
2. The complete table list of `0001_audit_store.sql`. I read only the first 80 lines (projects, API credentials, revocations, machines, ingestion batches, start of tasks), so the doc points to the file instead of listing tables. Which tables the app role may `INSERT` into, beyond "ingestion tables only", is from the SQL header comment.
3. The exact startup refusal codes other than `role-too-privileged`, `tls-required`, `tls-incomplete` and `tls-files-unreadable`. I did not read all of `startupChecks`.
4. The WSL2 networking sentence. I wrote it as guidance only; nothing in the code or evidence tests WSL2 to Windows reachability.
5. The legacy `start-task` refusal of opted-in projects (`audit-central-unsupported`, exit 3). It is from plan revision §5.5, and I did not grep `start-task.mjs`. The "audit-task-not-local" refusal for a missing local task is likewise from the plan only. I kept the AUDIT_BACKEND wording generic ("refuses") and did not name the code.
6. The exact label of the `kordrun status` section ("audit sync") and its output. I verified only the gating function `syncSectionWanted` in `audit-sync.mjs`, not the CLI rendering in `tools/cli/main.mjs` and `lifecycle.mjs`.
7. That the skills read `audit.storage` and `audit.audit_dir` from start and resume output. This is from plan §5.5, and I did not read the plugin skill diffs (I2 owns them). Check the USER_WORKFLOWS section against `plugin/skills/*/SKILL.md` before applying it.
8. `runtime sync --all` and the summary command output kinds. These are verified in `syncMain`. The timeouts (2 s/10 s automatic, 5 s/120 s explicit) are verified from the constants.
9. Which test files hold which coverage (roadmap checklist "Acceptance check" column). File names come from the plan §7.2 and the `SERVICE_FILES` constant. I did not open the tests, so mapping individual rows to files, for example the `PG*` isolation test and the clean-repository checks, is inferred.
10. That the Windows runner exposes `PGBIN` with `initdb.exe`. The workflow step checks for it, but I have no hosted result.
11. The cluster-mode binary discovery order. I saw `KORDRUN_TEST_PG_BIN` and `PGBIN` in the harness and `/usr/lib/postgresql/*/bin` in its header comment. The order in the doc follows the header comment.
12. The collector byte-identical claim (row 3) depends on the invariants test and the diff to `77db725`. `git status` shows no collector files modified, but I did not run the test.
13. The roadmap restructure (2d) moves item bodies by reference ("[original item N body, unchanged]") instead of reproducing about 4 KB of verbatim text. The applier must do a literal cut and paste of lines 193-207, and the list renumbering (a new list starting at `14.`) must be rendered and checked.
14. `README` line 17 and the `AGENTS.md` and `CLAUDE.md` sentences are long single-line paragraphs. I replaced only the quoted substrings, which I copied exactly.
15. The "Updated: 2026-12-10" date follows the session date.

Files relevant to the patch (all under `c:\Users\mmiha\Programming\kordrun`): `docs\AUDIT_BACKEND.md` (new), `docs\WORKFLOW_PLATFORM_ROADMAP.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs\USER_WORKFLOWS.md`, `docs\AGENT_AUDIT.md`, `docs\WORKFLOW_CONFIG_CONTRACT.md`, `docs\CONFIG_LOADER.md`, `docs\CI.md`.
