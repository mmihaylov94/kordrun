# W-planner (D002): final plan for the PostgreSQL audit backend and offline sync

Read-only; I edited nothing. This replaces the draft (D001, `agents/001-planner-result.md`). Where a section is unchanged, I refer to it as "draft §N" and state the deltas only. Every changed section is written out in full.

**Inputs read in D002:**
- `agents/002-planner-resume-prompt.md`
- `questions/001.md` (attempt 2 is in force)
- `decisions/002-draft-dispositions.md`
- the root `.gitignore`: line 1 `node_modules/` already ignores `service/node_modules/` at any depth, so no `.gitignore` edit is needed
- the install calls in `tests/package.test.mjs`: it already packs and installs offline with `--ignore-scripts` and a temporary npm cache, and checks that there are no dependency fields

**Project skills:** none were listed, so none were applied.

---

## 1. Scope and exclusions (changed)

**In scope:** one PR against main with:
- the roadmap reorder;
- a separate private service package `service/`: `pg` pinned with a lockfile, migrations, migration and credential commands, the ingestion and retrieval service;
- dependency-free offline sync in the root runtime, with status and the optional summary;
- config schema v3 opt-in and machine file v2;
- real-PostgreSQL tests: supplied-server mode locally against `kordrun_dev`, cluster mode in both required CI checks;
- docs.

**Exclusions:**
- **Kept from draft §1:** the live pilot (step 10); historical import and folder removal (step 13); vector search; hosting, daemonizing and backups (step 15); collector code, services and stores (the collector's `central_sync` stays "not configured"); permission profile changes; npm publication; a version bump; live Claude sessions; opting in the Kordrun repository.
- **Changed:**
  - This task never connects to database `kordrun`. The owner migrates it during the pilot.
  - The service package is not shipped in the root package, the plugin artifact or the release tarball, and it is not published.
  - There are no `kordrun audit` subcommands in the root CLI.

## 2. Roadmap reorder

Unchanged from draft §2:
- Step numbers stay stable.
- After the `1.`–`9.` list comes a block titled "Central audit and pilot — execution order agreed 2026-12-10" with bold-led paragraphs in this order: Step 11 (store and service), Step 12 (offline sync of new records), Step 10 (pilot, including the migration of `kordrun`), Step 13 (history import). A new ordered list then starts at `14.`.
- Also update the status line, the "Audit storage decision" paragraph and a step 11/12 checklist.

One addition: step 11's text names `service/` as a separate private package with `pg`, outside the shipped package.

## 3. Database design (delta only)

Draft §3 holds, with one change.
- Every migration is a template with two placeholders: `{{schema}}` and `{{app_role}}`.
  - Both are substituted as double-quoted identifiers.
  - The schema name is validated against `^[a-z_][a-z0-9_]{0,62}$`. The default is `kordrun_audit`.
  - `0001` starts with `CREATE SCHEMA IF NOT EXISTS {{schema}}`, which needs CREATE on the database for the migrator.
  - `schema_migrations` lives inside the target schema.
  - The checksum is `sha256-utf8-lf-v1` of the template, never of the substituted text.
- All SQL issued by the service is schema-qualified with the validated identifier. Nothing relies on `search_path`.
- Prerequisite: PostgreSQL 13 or later (for `gen_random_uuid()`). `migrate --status` and the harness check `server_version_num >= 130000`.

## 4. PostgreSQL client and the service package (replaces draft §4 entirely)

### 4.1 Layout

```
service/
  package.json        private service package (below)
  package-lock.json   committed, lockfileVersion 3, generated with --ignore-scripts
  bin/kordrun-audit.mjs
  lib/pg-config.mjs   dependency-free: buildPgConfig, PG env scrub list
  lib/errors.mjs      dependency-free: mapDbError
  lib/validate.mjs    dependency-free: batch/path/record validation, documentKind
  lib/token.mjs       dependency-free: credential token format, generation, sha256 hashing, timingSafeEqual compare
  lib/config.mjs      dependency-free: resolve machine-local settings, read password files
  lib/db.mjs          the ONLY module importing pg: pool, transaction helper, advisory locks
  lib/migrate.mjs  lib/credentials.mjs  lib/ingest.mjs  lib/queries.mjs  lib/service.mjs  lib/log.mjs
  migrations/0001_audit_store.sql
```

### 4.2 `service/package.json`

```json
{ "name": "kordrun-audit-service", "version": "0.1.0-dev.0", "private": true, "type": "module",
  "license": "UNLICENSED", "description": "Kordrun central audit service and migration command (not shipped, not published)",
  "engines": { "node": ">=22" },
  "dependencies": { "pg": "<exact x.y.z>" } }
```

- The pin is the newest `pg` 8.x release on the registry at implementation time, written without `^` or `~`. The version and the lockfile integrity hash go in the task evidence.
- There is no `scripts` block. Tests run from the root test list, and the package has no lifecycle scripts.
- There are no `workspaces` in either package. The root `npm` commands never touch `service/`.
- Install command: `npm ci --ignore-scripts --prefix service`. It needs the registry or a primed cache once.
- `pg-native` is not installed. It is an optional peer that `pg` loads only when it is explicitly asked for.

### 4.3 Entry command

`node service/bin/kordrun-audit.mjs <command>`:
- `migrate --status`
- `migrate`
- `serve [--listen-host <h>] [--listen-port <n>]`
- `credential issue --project <key> --label <text> --out <abs file> [--repository <owner/name>]`
- `credential revoke --key-id <id> --reason <text>`
- `credential list --project <key>`

Common flag: `--schema <name>`. A flag takes precedence over the machine file.

**How settings are read:**
- Settings come from the machine file through `KORDRUN_MACHINE_FILE`, or the default location: `%APPDATA%\Kordrun\machine.json`, POSIX `$XDG_CONFIG_HOME/kordrun/machine.json`.
- Database credentials are used only by `migrate`, `credential` (migrator role) and `serve` (app role).

**Exit codes:**

| Code | Meaning |
|---|---|
| 0 | ok |
| 1 | refused or failed |
| 2 | usage |
| 3 | precondition (configuration, schema drift, roles) |

**Output:** JSON on stdout. Logs are JSON lines on stderr. Output never contains the host, port, user, database name, password, password file path or credential secret. It uses labels only, such as "the configured database" and "the migrator role".

### 4.4 Imports between the packages

- The service imports only dependency-free root modules, by relative path:
  - `../../tools/workflow/audit-hash.mjs`
  - `../../tools/workflow/machine-local.mjs` (and what it imports)
- The root package never imports `service/` statically. Root test files reach service modules only through a dynamic `import()` of a computed path, after checking that `service/` and, where needed, `service/node_modules/pg` exist. The packaging test asserts this.

### 4.5 Exclusion from shipped artifacts

- The root `package.json` `files` allowlist gains no `service/` entry, so neither `npm pack` nor `release:pack` includes it.
- `scripts/plugin-package.mjs` already works from a closed list, and no service file is added to it.
- `service/node_modules/` is already ignored by Git, so `runtime fingerprint` and `ls-files --others --exclude-standard` do not see it.

### 4.6 `pg` configured from explicit options only

1. **Environment scrub.** `bin/kordrun-audit.mjs` deletes every `process.env` key matching `/^PG/` before the first dynamic `import('pg')`. This covers `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`, `PGPASSFILE`, `PGOPTIONS`, `PGAPPNAME`, `PGCONNECT_TIMEOUT`, `PGCLIENTENCODING`, `PGBIN` and the rest. The test harness also starts service children with an environment that has no `PG*` keys.
2. **Explicit configuration.** `buildPgConfig(db, role, { readPassword })` returns a complete object:
   - `host`, `port`, `database`, `user`;
   - `password`: always a non-empty string read from the password file. `pg` consults pgpass only when no password is supplied, so this rules pgpass out;
   - `ssl`: `false` for `disable`, `{ rejectUnauthorized: false }` for `require`, `{ rejectUnauthorized: true, ca: <ca_file bytes, if set>, servername: host }` for `verify-full`;
   - `application_name: 'kordrun-audit'`;
   - explicit values for every other connection key that falls back to an environment variable in the pinned version: `options`, `client_encoding`, `fallback_application_name`, `connectionTimeoutMillis`, `statement_timeout`, `query_timeout`, `idle_in_transaction_session_timeout`, and any others the pinned source shows;
   - never `connectionString`.

   I1 lists the keys from the pinned source in a comment, and a unit test asserts that every listed key is present.
3. **SSL mode.** The default is `verify-full`. `require` and `disable` must be set explicitly. `disable` with a non-loopback host logs a single warning (`database-connection-unencrypted`) and `migrate --status` reports it.

### 4.7 Error mapping

`mapDbError(err) -> { code, sqlstate, constraint }`:

| Condition | `code` |
|---|---|
| SQLSTATE `28P01`/`28000` | `db-auth-failed` |
| errno `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `EHOSTUNREACH`, `ECONNRESET`, or a connect timeout | `db-unavailable` |
| TLS or certificate errors | `db-tls-failed` |
| `42501` | `db-permission-denied` |
| `P0001` (append-only trigger) | `db-append-only` |
| anything else | `db-error`, with `sqlstate` |

- Only `code`, `sqlstate` and `constraint` are kept. The mapping drops `message`, `detail`, `hint`, `where`, `query`, the parameters and any address.
- Logs and HTTP bodies carry the mapped object only: 503 for `db-unavailable`, 500 otherwise.
- Callers that branch on constraints (for example `slug-conflict`) use `constraint` names that the migration declares.

### 4.8 Service behavior

Unchanged from draft §5: the routes, payloads, validation, limits, error codes, the bind and TLS policy, the redaction rules for logs, and the startup refusals. The only change is that DB-caused refusals use the mapped codes above.

- **Credentials:** as in draft §5. Issued, revoked and listed only by `credential …` as the migrator. The app role can only SELECT them. The token is written only to the `--out` file: exclusive create, mode 0600 on POSIX, refused inside a Git repository.
- **Migration:** as in draft §5, now invoked as `node service/bin/kordrun-audit.mjs migrate [--status]`.
- **`--status` role preflight:** `migrate --status` adds a read-only `role_checks` list: app role not superuser, app role without CREATE on the database and the schema, app role not a member of the migrator role, migrator owns the database or has CREATE on it, server ≥ 13, connection encrypted. Each entry is `pass` or `fail` with labels only.

## 5. Runtime sync client (root; draft §7 unchanged, dependency-free)

- `tools/workflow/audit-sync.mjs` uses `node:http`/`node:https` (with `ca` from `audit_central.ca_file`) and `node:crypto`.
- The rest of draft §7 is unchanged: store layout, root split, triggers, outbox and acks, backoff, hydration, status, summary at `<tasks.root>/<task-id>.md`, telemetry read-only from the collector store, and byte-identical behavior for projects that have not opted in.

## 6. Configuration (draft §6 confirmed, with deltas)

- **Opt-in:** committed `kordrun.config.json` `schema_version: 3`, `audit: { storage: "repository"|"central", summary: boolean }`. Accepted by the owner (Q3).
- **Machine file `schema_version: 2`, `audit_central`:** as in draft §6, plus `database.schema` (optional, default `kordrun_audit`, same pattern as §3).
- **Location:** `KORDRUN_MACHINE_FILE` (absolute) if set, otherwise `%APPDATA%\Kordrun\machine.json` or `$XDG_CONFIG_HOME/kordrun/machine.json`.
- **Password files:**
  - The password is the whole file, with one trailing `\n` or `\r\n` removed.
  - Regular file, not a link, at most 4 KiB, outside every Git repository.
  - On POSIX, any group or other permission bit is refused. On Windows, the docs give ACL guidance.
- **Isolation in tests:** tests never read the real machine file implicitly. Every test runs with `KORDRUN_REQUIRE_OVERRIDES=1`, which ignores the default-located file, and sets `KORDRUN_MACHINE_FILE` to a file of its own. Supplied-server mode reads the owner's dev file only through `KORDRUN_TEST_PG_MACHINE_FILE` (§7).
- **Owner's dev file:** a separate file, not the default `machine.json`. For example `%APPDATA%\Kordrun\machine.kordrun-dev.json` on Windows, and on WSL `~/.config/kordrun/machine.kordrun-dev.json` with POSIX password files at mode 0600:

```json
{
  "schema_version": 2,
  "audit_central": {
    "database": {
      "host": "<db-host>",
      "port": <port>,
      "name": "kordrun_dev",
      "sslmode": "verify-full | require | disable",
      "ca_file": "<absolute path; only for verify-full with a private CA>",
      "migrator_user": "kordrun_migrator",
      "migrator_password_file": "<absolute path outside any repository>",
      "app_user": "kordrun_app",
      "app_password_file": "<absolute path outside any repository>"
    }
  }
}
```

  `schema` is left out because the harness passes a per-run schema. The coordinator never reads or prints this file or the password files.
- **Pilot file:** the default `machine.json` gets the same `database` object with `"name": "kordrun"`. During the pilot it also gets `service`, `service_url`, `credential_dir` and `sync_dir`.

## 7. Verification design (replaces draft §9)

### 7.1 Harness (`tests/pg-harness.mjs`, not in the test list)

**Mode selection:**

| Condition | Mode |
|---|---|
| `KORDRUN_TEST_PG_MACHINE_FILE` set (absolute) | supplied |
| else `KORDRUN_TEST_PG_BIN` set, or `/usr/lib/postgresql/*/bin` / `%PGBIN%` found | cluster |
| neither | unavailable |

When unavailable, tests skip with a reason. Under `KORDRUN_TEST_PG=require` they fail instead.

The same skip-or-fail rule applies when `service/node_modules/pg` is missing. The message is "service dependencies not installed (run `npm ci --ignore-scripts --prefix service`)".

**Supplied mode** (local, the owner's server, `kordrun_dev`):
- It reads the owner's file through `KORDRUN_TEST_PG_MACHINE_FILE`.
- **Hard refusal before any connection:** a database name equal to `kordrun` (case-insensitive, after trimming), or a missing name. The run fails, not skips: "Supplied-server tests refuse the pilot database; point KORDRUN_TEST_PG_MACHINE_FILE at a file for the development database."
- Per run, the migrator runs `CREATE SCHEMA "kordrun_test_<12 hex>"` and `COMMENT ON SCHEMA … IS 'kordrun-test-run <iso>'`. Migrations run into that schema with `--schema`.
- **Teardown:** `DROP SCHEMA … CASCADE` as the migrator.
  - It runs in `after()` hooks.
  - It also runs on failure, through a `try/finally` around each file's work and a process `exit`/`SIGINT` handler.
  - At start, the harness drops leftover `kordrun_test_[0-9a-f]{12}` schemas whose `kordrun-test-run` comment is older than 24 hours. It never touches other schemas.
- The existing `kordrun_migrator` and `kordrun_app` roles are used, with no role creation.
- Service child processes get `KORDRUN_MACHINE_FILE=<owner dev file>` plus `--schema` and `--listen-port <free>`, with no `PG*` environment.
- Runtime client processes get a separate temporary machine file holding only `sync_dir`, `credential_dir` and `service_url` (no secrets).
- It never prints settings. Assertion messages use labels.

**Cluster mode** (CI, or local with binaries):
- `initdb` in a temporary directory: `-U <super> --auth=scram-sha-256 --pwfile`, UTF8, locale C.
- `pg_ctl start -w` on 127.0.0.1 and a free port, with `unix_socket_directories=''`.
- It creates `kordrun_migrator` and `kordrun_app` (random passwords, password files in the temporary directory at mode 0600) and a database `kordrun_test_db` owned by the migrator with `REVOKE CREATE ON DATABASE … FROM PUBLIC`.
- It writes a temporary machine file, then follows the same per-run schema path as supplied mode.
- Teardown stops the cluster and deletes the temporary directory.
- TLS sub-tests use a throwaway certificate generated by `openssl`, which is required in CI. No key is committed.

**Role preconditions** (checked by the harness at start in both modes; in supplied mode a failure is a failure, never a skip):

| Precondition | Needed by | Failure message (labels only) |
|---|---|---|
| Server ≥ 13 | all real-PostgreSQL files | "The configured server is older than PostgreSQL 13." |
| Migrator has CREATE on the database, or owns it | per-run schema creation (all real-PostgreSQL files) | "Supplied-server mode needs CREATE on the configured database for the migrator role to create and drop kordrun_test_<hex> schemas. As the database owner run: GRANT CREATE ON DATABASE kordrun_dev TO kordrun_migrator;" |
| App role can CONNECT | service, e2e | "The app role cannot connect to the configured database (GRANT CONNECT …)." |
| App role is not superuser, has no CREATE on the database, and is not a member of the migrator role | the denial tests in `audit-schema` (they would otherwise pass or fail for the wrong reason) | "The app role has more privileges than the audit store allows (<which check>); remove them before running these tests." |

### 7.2 Test files (all under `tests/`, owned by T1)

**Run everywhere, no PostgreSQL:**
- `audit-service-unit.test.mjs`: the dependency-free service modules, no `pg` needed.
  - `buildPgConfig`: every environment-fallback key is explicit; no `connectionString`; the SSL mapping.
  - The `/^PG/` scrub list.
  - `mapDbError`: SQLSTATE mapping, with no message, detail, address or parameter text in the output.
  - Token format, hashing and constant-time compare.
  - Password file rules.
  - `validate.mjs` (paths, sizes, hashes, record parsing) and `documentKind`.
- `audit-config.test.mjs`: config v3, with v1 and v2 unchanged; machine file v2 with `database.schema`; refusals; the test guard.
- `audit-sync.test.mjs`: as in draft §9, with a fake service.
- `audit-optout.test.mjs`: as in draft §9, byte-for-byte for projects that have not opted in.
- `audit-packaging.test.mjs`:
  1. Pack the root package and run `release:pack`.
  2. Install the root tarball with `npm install --offline --ignore-scripts --no-audit --no-fund --package-lock=false` from an empty temporary `npm_config_cache` and an isolated userconfig. It succeeds.
  3. The root tarball, the release tarball and the plugin artifact contain no `service/` path, no `node_modules`, and no file that imports `pg`.
  4. Their `package.json` has no `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` or `bundleDependencies`, and no `preinstall`, `install`, `postinstall`, `prepare`, `prepack` or `postpack` script.
  5. No shipped root module statically imports `service/`.
  6. `service/package.json` is `private: true`, pins `pg` exactly (no range characters), has no lifecycle scripts and no workspaces, and `service/package-lock.json` exists and names the same `pg` version.

  In CI this runs after `npm ci --prefix service`, which proves the exclusion while `service/node_modules` is present.

**Need real PostgreSQL and `service/node_modules`:**
- `audit-schema.test.mjs`: as in draft §9, plus:
  - checksums over the templates;
  - `--schema` isolation;
  - `migrate --status` `role_checks`;
  - refusal of database `kordrun` (this needs no connection).
- `audit-service.test.mjs`: as in draft §9, plus `pg` environment isolation:
  - With garbage `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, `PGSSLMODE` and `PGOPTIONS`, plus a `PGPASSFILE` holding the correct password, the service still connects from the machine file.
  - With a deliberately wrong password file, it fails with `db-auth-failed` instead of falling back.
  - Logs and stdout contain no settings or secrets.
- `audit-e2e.test.mjs`: as in draft §9, with two fixture projects, a feature task, a bug task, a follow-up, an outage and restart, a crash before ack, batch replay, complete retrieval without duplicates, cross-project denial, and repositories left clean. The service runs as `node service/bin/kordrun-audit.mjs serve` children in the selected mode.

### 7.3 Scoped checks (one route per snapshot; the coordinator runs them manually because the repository is unconfigured)

- **Fast:**
  `node --test tests/audit-service-unit.test.mjs tests/audit-config.test.mjs tests/audit-sync.test.mjs tests/audit-optout.test.mjs tests/audit-packaging.test.mjs`
- **Local real PostgreSQL** (Windows and/or WSL, after `npm ci --ignore-scripts --prefix service`):
  `KORDRUN_TEST_PG=require KORDRUN_TEST_PG_MACHINE_FILE=<owner dev file> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-e2e.test.mjs`
- **Regression sample and code-final checks:** as in draft §9. `npm run validate`, `npm run test:shards`, then `npm run check` once on Windows and once on WSL at code-final. Hosted CI via `ci wait --timeout-minutes 45`.

## 8. CI (changed)

**Linux job:**
- Job-level `env: KORDRUN_TEST_PG: require`.
- After setup-node, add:
  1. "Install the private service package (pinned pg, no scripts)": `npm ci --ignore-scripts --prefix service`.
  2. "Locate the PostgreSQL server binaries": takes the highest `/usr/lib/postgresql/*/bin` containing an executable `initdb`, exports `KORDRUN_TEST_PG_BIN` to `GITHUB_ENV`, and fails otherwise.
- `npm run check` and the packaging steps stay as they are.
- `timeout-minutes` goes from 30 to 40.

**Windows shards (all four):**
- The same `env`, and the same `npm ci --ignore-scripts --prefix service` step after setup-node.
- A locate step requiring `$PGBIN/initdb.exe`, exporting `KORDRUN_TEST_PG_BIN=$PGBIN`.
- `timeout-minutes` stays at 15.

**Aggregate job:** unchanged. Require mode means a real-PostgreSQL file cannot pass by skipping.

**Unconfirmed until the first hosted run:** `PGBIN` on windows-2025 and the server binaries on ubuntu-24.04. If either is missing, the fallback is an explicit install step, recorded as a decision in the audit.

**Shard assignment:** add to `scripts/test-shards.mjs` with `'estimated'` weights. My rough sums of the current weights are about 1012 / 831 / 1007 / 836 s, and the longest file is 377 s, in shard 1.

| Shard | New files (estimated seconds) | Estimated wall time |
|---|---|---|
| 1 | `audit-sync` (60) | about 357 s (the longest file sets it at about 377 s) |
| 2 | `audit-e2e` (240), `audit-config` (5), `audit-packaging` (60) | about 379 s |
| 3 | `audit-optout` (90) | about 366 s |
| 4 | `audit-service` (150), `audit-schema` (60), `audit-service-unit` (5) | about 350 s, plus validation and packaging |

- Target: every shard at or under about 7 minutes, plus about 30 s for `npm ci`.
- T1 replaces the estimates with measured times after the first hosted run.
- Remote-server latency does not apply in CI, because CI uses cluster mode.

## 9. Slices and ownership (replaces draft §8; disjoint files)

**I1, service package:**
- All of `service/**`: `package.json`, `package-lock.json` (generated with `--ignore-scripts`), `bin/`, `lib/`, `migrations/0001_audit_store.sql`.
- No root files.

**I2, root runtime, config and status:**
- New: `tools/workflow/audit-sync.mjs`, `tools/workflow/audit-hash.mjs` (delivered first; I1 imports it), `docs/workflow-config/project-config.v3.schema.json`.
- Edit:
  - `plugin-runtime.mjs`, `task-record.mjs`, `audit-report.mjs`, `agent-audit.mjs` (if needed), `start-task.mjs`, `project-context.mjs`, `config-schema.mjs`, `config-loader.mjs`;
  - `machine-local.mjs`: machine file v2, `database.schema`, and `resolveAuditCentral()` returning `{value, source}` leaves, consumed by `service/lib/config.mjs`;
  - `scripts/plugin-package.mjs`: runtime list += `audit-sync.mjs`, `audit-hash.mjs`; assets += the v3 schema;
  - `tools/cli/main.mjs` and `tools/cli/lifecycle.mjs`: only the `kordrun status` "audit sync" section, which calls `syncStatus` and makes no network call.

**T1, test writer:**
- New: `tests/pg-harness.mjs` and the nine test files in §7.2.
- Edit:
  - `package.json`: the test list only; `files` is unchanged;
  - `scripts/test-shards.mjs`;
  - `.github/workflows/workflow-tools.yml`;
  - existing tests only where they enumerate the package, plugin or release file lists.

**Docs drafter:** §11, after the code-final snapshot.

**Coordinator:** the task audit only.

**Settled interfaces:**
- HTTP API and payloads: draft §5.
- Credential file format: draft §5.
- `audit-hash.mjs`: `sha256Raw(buf) -> hex`, `sha256Utf8Lf(buf) -> hex|null`, `isUtf8(buf) -> boolean`.
- `resolveAuditCentral(options) -> { sync_dir, credential_dir, service_url, ca_file, service:{listen_host, listen_port, tls_cert_file, tls_key_file}, database:{host, port, name, schema, sslmode, ca_file, app_user, app_password_file, migrator_user, migrator_password_file} }`, with every leaf `{value, source}`.
- `syncStatus({ syncDir })`: draft §7.
- `buildPgConfig(database, role, { readPassword })` and `mapDbError(err)`: §4.

**Order:**
1. I2 delivers `audit-hash.mjs`, machine file v2 and config v3.
2. I1 builds the service against stub settings objects.
3. T1 writes the harness and the unit, config and packaging tests, then the sync, service and e2e tests.
4. Integration on one snapshot, then review, then docs.

## 10. Acceptance criteria (renumbered; replaces draft §10)

1. **Roadmap:** the order is 11, 12, 10, 13 as in §2, step numbers are unchanged, and a step 11/12 checklist exists.
2. **Migration template:** `0001_audit_store.sql` creates the draft §3 tables, constraints, append-only triggers and grants in `{{schema}}` for `{{app_role}}`. `schema_migrations` records each version with the checksum of its template.
3. **Migrate command** (`node service/bin/kordrun-audit.mjs migrate`):
   - It is idempotent.
   - It refuses a changed or unknown applied migration, a database-name mismatch, a connection that neither owns the database nor has CREATE on it, and an invalid schema name.
   - `--status` changes nothing and reports applied and pending versions plus `role_checks`.
   - Neither form prints connection settings.
4. **Denials:** the app role cannot CREATE, ALTER or DROP objects, create schemas, or UPDATE, DELETE or TRUNCATE (42501, mapped to `db-permission-denied`). The triggers block UPDATE and DELETE for the migrator too (`db-append-only`).
5. **Service startup refusals:** schema drift; schema-owner or CREATE rights; a non-loopback bind without TLS.
6. **Credentials:** issued only by `credential issue` as the migrator, to an exclusive file at mode 0600 outside repositories. Stored only as a hash. Revocable. A revoked or unknown credential gets 401.
7. **Batch validation** rejects hash mismatches, unsafe paths, oversize items, malformed or mismatched records, and missing evidence, all-or-nothing.
8. **Replay:** the same idempotency key and body returns `replayed` with no new rows. The same key with a different body gets 409.
9. **Immutability:** records are immutable per sequence. Other documents gain revisions only on changed content, and earlier revisions stay retrievable.
10. **Project boundaries:** 403 for a project mismatch, 404 for another project's task, and search never crosses projects.
11. **Retrieval:** startup, resume index, records, raw documents with hashes, report, deterministic export and search work against real PostgreSQL.
12. **Stored values:** configured, requested and observed model and effort are separate columns. Unknown token fields are NULL. Recorded, event and ingested times are separate.
13. **Logs** contain no credentials, secrets, passwords, DB host, port, user or database name, bodies or query strings.
14. **`pg` client (replaces the draft's wire-client criterion):**
    - `service/` is a separate private package with `pg` pinned exactly and a committed lockfile, installed with `npm ci --ignore-scripts`.
    - Only `service/lib/db.mjs` imports `pg`.
    - `pg` is configured from explicit options only: every environment-fallback key is set, the password is always supplied (so pgpass is never read), and `PG*` variables are scrubbed before `pg` loads. `PG*` variables and `PGPASSFILE` demonstrably do not influence the connection.
    - Database errors are mapped to `{code, sqlstate, constraint}` with no message, detail, parameter or address text.
    - `verify-full` and `require` TLS work against a real server in cluster mode.
15. **Config:** v3 `audit` validates and v1/v2 resolve unchanged. Machine file v2 `audit_central`, including `database.schema` (default `kordrun_audit`), validates, v1 is unchanged and the test guard is honoured.
16. **Opted-in runtime:** draft criterion 16, unchanged. Commands work with the service down and write only under the sync store.
17. **Sync:** draft criterion 17. Ordered upload, verbatim resend after a crash or restart, no duplicates.
18. **Automatic sync:** draft criterion 18. Bounded and never failing the command. Status shows pending uploads without network access.
19. **Resume:** draft criterion 19. Hydration with hash checks, or exit 3 `audit-unavailable`. A missing sync dir gives `audit-sync-unavailable`.
20. **Summary:** draft criterion 20. One `<tasks.root>/<task-id>.md` covering follow-ups and linking the audit ID, deterministic, excluded from the fingerprint.
21. **Clean repositories:** draft criterion 21. No task directory and no working-tree copy of an uploaded document in either fixture repository.
22. **Non-opted-in projects:** draft criterion 22. Byte-for-byte unchanged, and the existing suite passes.
23. **Test data safety (adjusted):**
    - Tests never connect to database `kordrun`. Supplied mode refuses that name before connecting.
    - Supplied mode creates and always drops a per-run `kordrun_test_<hex>` schema in the development database, and removes only stale harness schemas.
    - Tests read settings only from their own machine file (`KORDRUN_MACHINE_FILE`, `KORDRUN_TEST_PG_MACHINE_FILE`, under `KORDRUN_REQUIRE_OVERRIDES=1`) and never print them.
    - The export contains no machine-local values or secrets.
24. **Real-PostgreSQL coverage (adjusted):**
    - The three real-PostgreSQL files run, not skip, in both required checks, in cluster mode with `KORDRUN_TEST_PG=require`.
    - Locally they run in supplied mode against `kordrun_dev` when configured. Otherwise they skip with a stated reason.
    - Role precondition failures produce the §7.1 messages.
25. **Packaging (adjusted):**
    - The root package keeps zero dependencies, `private: true` and no lifecycle scripts.
    - Its tarball installs offline from an empty npm cache with `--ignore-scripts`.
    - The root tarball, the release tarball (CLI and Windows/WSL collector) and the plugin artifact contain no `service/`, no `node_modules` and no `pg` import, even when `service/node_modules` exists.
    - The plugin artifact includes `audit-sync.mjs`, `audit-hash.mjs` and the v3 schema, and its import scan passes.
26. **Docs:** the §11 docs are updated, including the pilot command sequence.
27. **Untouched:** collector code, collectors and existing audit history are unchanged. No machine service is installed.
28. **Delivery:** one PR against main with both required checks passing on the final head.

## 11. Documentation (updated)

- **New `docs/AUDIT_BACKEND.md`:**
  - architecture, including the separate private `service/` package and why it is not shipped;
  - schema, roles and the `role_checks`;
  - the machine file v2 example with placeholders and the password-file rules;
  - the dev/test file of §6 and the `kordrun_dev` preconditions (§7.1 table);
  - running the tests in both modes;
  - credential issue and revoke;
  - `serve`, the bind/TLS policy and the WSL2 networking note;
  - opting a project in;
  - local capture verification: `runtime sync status`, `runtime sync verify`, `runtime sync export`, `kordrun status`;
  - retention and backup boundaries;
  - limits.
- **The pilot command sequence, documented exactly:**
  1. From a checkout at the merged main commit: `npm ci --ignore-scripts --prefix service`
  2. Fill `audit_central.database` in `%APPDATA%\Kordrun\machine.json` (or `$XDG_CONFIG_HOME/kordrun/machine.json`) with `"name": "kordrun"`, the migrator and app users, and the absolute password file paths.
  3. `node service/bin/kordrun-audit.mjs migrate --status` (read-only; check that every `role_checks` entry passes)
  4. `node service/bin/kordrun-audit.mjs migrate`
  5. `node service/bin/kordrun-audit.mjs migrate --status` (confirms nothing is pending)
- **Also update** the files listed in draft §11: roadmap, README, AGENTS.md and CLAUDE.md (kept consistent; tests may use disposable cluster schemas or per-run schemas in the development database, never `kordrun`; the service package is not part of the shipped package), USER_WORKFLOWS.md, AGENT_AUDIT.md, WORKFLOW_CONFIG_CONTRACT.md (section 5 machine file v2 with `database.schema`; new section 18 for v3), CONFIG_LOADER.md, CI.md (the `npm ci --prefix service` step, PostgreSQL binaries, require mode, shards), WORKFLOW_AUDIT_RECORDS.md if it describes storage, and the plugin docs and skills (`audit_dir` for opted-in tasks).

## 12. Risks (updated)

1. **Root/audit split** in `plugin-runtime.mjs` is still the largest regression risk. It is covered by the unchanged suite plus `audit-optout`.
2. **Supply chain:** `pg` and its transitive packages are mitigated by the exact pin, the lockfile integrity hash, `--ignore-scripts`, and keeping them out of every shipped artifact. Updating them is a deliberate lockfile change.
3. **`pg` environment fallbacks** may change between versions. The explicit-key list is tied to the pinned version and enforced by a unit test and the isolation test.
4. **Owner's server and `kordrun_dev`:**
   - Missing grants (migrator CREATE, app over-privilege) block local real-PostgreSQL runs.
   - Network latency slows local e2e runs.
   - The roles are shared with the pilot database, but the data is separated by database and per-run schema.
   - A leftover schema after a hard kill is cleaned up by the 24-hour stale sweep.
5. **CI runners:** PostgreSQL availability is unconfirmed (`PGBIN`, initdb under an admin account through the pg_ctl restricted token). `npm ci` needs registry access in CI.
6. **Unchanged from the draft:** CI time growth, Claude permission prompts when the coordinator writes outside the checkout (seen only in the pilot), slug and concurrent-writer conflicts across machines (detected, not merged), generated views captured only at sync time, and PR size.

## 13. Owner questions and actions

**Questions:** none remaining that change interfaces or acceptance.

**Owner actions needed before local real-PostgreSQL runs.** Without them, local runs skip, or fail with the §7.1 messages, and real-PostgreSQL evidence comes from CI only.

1. Create the dev machine file of §6, with password files outside repositories (mode 0600 on WSL). Point `KORDRUN_TEST_PG_MACHINE_FILE` at it when running tests. Do this on each host you run tests from: Windows and/or WSL.
2. On `kordrun_dev`:
   - `kordrun_migrator` owns the database or has CREATE on it;
   - `kordrun_app` has CONNECT, is not superuser, has no CREATE on the database and is not a member of `kordrun_migrator`;
   - the server is PostgreSQL 13 or later.
3. Choose `sslmode`, and supply `ca_file` if the server certificate is not publicly trusted.
4. Run `npm ci --ignore-scripts --prefix service` once per host. This needs registry access.

The coordinator never reads or prints the machine file or the password files.

## 14. Uncertainties for the implementers

- The draft §14 items still apply: `bindTask` store handling, readers of unknown `task.json` keys, `audit-report` root assumptions, existing list-enumerating tests, the dispatch `profile` field names, and verify-run scratch for tree tasks.
- New:
  - the exact environment-fallback keys and pgpass behavior of the pinned `pg` version (I1 confirms from its source);
  - whether `npm ci --prefix service` on Windows bash works as written (T1 confirms in the first CI run).

Relevant paths:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\agents\002-planner-resume-prompt.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\decisions\002-draft-dispositions.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\questions\001.md
- c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\test-shards.mjs
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml
- c:\Users\mmiha\Programming\kordrun\.gitignore
