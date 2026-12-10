# W-planner (D005): plan revision 3, a delta over plan 002

Read-only; nothing was edited. The complete plan is plan 002 (`agents/002-planner-result.md`) plus this revision. Each section below replaces the plan 002 section with the same number. Sections not listed are unchanged, minus the cut items in §0.

**Inputs read:**
- `agents/005-planner-revision-prompt.md`, `agents/004-critic-result.md`, `decisions/003-critique-dispositions.md`.
- Call sites confirmed by grep:
  - the collector app file list (`collector.mjs:33`);
  - `join`/`safe`/`directory` uses with a task path in `plugin-runtime.mjs`, `start-task.mjs` and `task-record.mjs`;
  - `audit-report.mjs` `exportReport`/`exportSaved`/`main`;
  - the plugin skill and doc files.

**Project skills:** none were listed, so none were applied.

## 0. Cuts (removed from plans 001 and 002)

- **Search:** the search route, the `search tsvector` column, the GIN index and literal search are removed. They are deferred to step 14.
- **Client hydration on resume:** removed. A task missing from the local store gives exit 3 `audit-task-not-local`, with the message "cross-machine resume is not supported until step 13". The service keeps its resume-index endpoint.
- **`runtime sync export`:** removed. The service export covers export.
- **`tests/audit-packaging.test.mjs`:** removed. Its checks move into `tests/package.test.mjs` and `tests/release.test.mjs` (§7.2).

## 4. Service package (amended points only; the rest of plan 002 §4 stands)

**4.4 Imports.** The service imports only these dependency-free root modules:
- `../../tools/workflow/audit-hash.mjs` (hashes and path rules)
- `../../tools/workflow/audit-central-config.mjs` (§6), and whatever that module imports

`service/lib/config.mjs` reads settings only through `resolveAuditCentral` and `readSecretFile`. It never reads `machine.json`.

**4.6 Isolation from `pg` environment fallbacks** (this replaces "every key present"):
- `pg` falls back to `PG*` variables when a config value is falsy, so removing those variables is the real protection.
- The scrub `for (const k of Object.keys(process.env)) if (/^PG/i.test(k)) delete process.env[k]` runs in three places:
  - in `bin/kordrun-audit.mjs` before the first `pg` import;
  - in `lib/db.mjs` before every pool is created;
  - in every child environment the harness builds.
- `buildPgConfig` still sets all values explicitly, and the password is always a non-empty string, so pgpass is never consulted.
- `ssl.servername` is set only when `net.isIP(host) === 0`.
- The isolation test (garbage `PG*` values, plus a `PGPASSFILE` holding the correct password while the password file is wrong) is the proof.

**4.8 Migration and role checks:**
- The migration advisory lock key is `hashtextextended('kordrun-migrate:' || <schema>, 0)`, so migrations into different schemas never block each other.
- `role_checks` gains `app-no-create-public`: the app role must not have CREATE on schema `public`.
- The documented fix for PostgreSQL 13 and 14 is `REVOKE CREATE ON SCHEMA public FROM PUBLIC;`, run by the owner of schema `public` on `kordrun_dev` and `kordrun`.

**Search:** removed (§0).

## 5. Runtime sync, task-file abstraction, binding and capture (replaces plan 002 §5 and draft §7 where they differ)

### 5.1 Task-file abstraction (M3)

New dependency-free module `tools/workflow/task-files.mjs`. It is not a collector app file.

```js
export function taskFiles({ repoRoot, auditRoot, central = false, lockDir = null, durable = false })
  -> { repoRoot, auditRoot, central,
       path(taskPath, rel = ''),            // safe absolute path under auditRoot; no links (current plugin-runtime `safe`)
       read(taskPath, rel, opts), write(taskPath, rel, data, opts), create(...), remove(...), move(...),
       mkdir(...), list(...), exists(...),  // the current plugin-runtime helpers (lines 372-487) moved here, fsync when durable
       lock(taskPath) -> { lock, label, redact } }   // lockDir ? <lockDir>/<name>.lock labelled '<audit-store>/locks/<name>.lock' : today's <git-dir> location
export function repositoryTaskFiles(repoRoot)        // auditRoot = repoRoot, central false, lockDir null, durable false: today's behavior by construction
```

- `audit-sync.mjs` exports `centralTaskFiles(repoRoot, project)`, which returns the tree variant: `auditRoot = <store>/projects/<id>/tree`, `lockDir = <store>/projects/<id>/locks`, `durable: true`.
- `deps.root` stays the repository root, used for Git and as the working directory for commands (`verify-run.mjs` uses `cwd: deps.root`).
- Every task-file access goes through the abstraction.

**Required call sites (I2):**

| File | Functions |
|---|---|
| `plugin-runtime.mjs` | `readTask` (63, 65), `hasConfigEvidence` (86), `hasConfigRecords` (91), `taskAt`, `taskConfiguration`, `verifyConfigured`, `overridesFor`, `listBranchTasks` (338), the file helpers 372-487 (become thin wrappers or are removed), `taskContext`, `resumePortable`, `bindPortable`, `recordedProfile` and `specialistProfile` (`latestConfigResolution`), `captureHook` (596), `deliverEvent`, `consumerDeps` (`readTaskRecords` plus all file deps; `manifest` stays on the repository), `collectorObservations`, `overrideCommand`, `progressCommand`, `resumeProgress`, `main` `record` and `report` branches, `startPortable` (`initializeTask`), `prepare` (§5.3) |
| `task-record.mjs` | `taskDirectory` (84); `lockLocation` (1560) uses an `options.lockDir`, or the tree marker `kordrun-audit-tree.json`, when present; `main` (1898) accepts `{ files }` instead of deriving the root from `git rev-parse --show-toplevel`; the exported functions keep `(root, taskPath, options)` with `root` = the task-file root; `repository` checks stay on `repoRoot` through `options.repository`; `pathOK` is imported from `audit-hash.mjs` |
| `start-task.mjs` | `planTask` existence checks (83-84) use an injected `files`; `writeTask` (232) stays repository-only (unconfigured path); the legacy CLI `main` refuses opted-in projects (§5.5) |
| `audit-report.mjs` | `exportReport` (866) and `exportSaved` (1061) take a `taskRoot` option (default `root`); `main` passes it; `collectSources` stays on the repository |
| Routed through deps (confirm, change only if they bypass deps) | `verification.mjs`, `verify-run.mjs`, `ci-readiness.mjs`, `delivery.mjs`, `progress.mjs`, `dispatch-profile.mjs`; `routing.mjs` correctly stays on the repository (agents and skills) |

**Source-scan test** (in `tests/audit-invariants.test.mjs`):
- Scope: every `tools/workflow/*.mjs` and `tools/cli/*.mjs` except tests and `task-files.mjs`.
- It fails on `/\b(join|resolve|safe|directory|directoryWithin)\(\s*(realpathSync(\.native)?\()?root\)?\s*,\s*(taskPath|binding\.task_path)\b/`.
- The allowlist is exact: `start-task.mjs` `writeTask` and `planTask`'s repository-only branch, each with its reason. A new match fails the test.

### 5.2 Sync bookkeeping (M1)

**Per-task files** under `sync/<task-id>/`:

| File | Content |
|---|---|
| `state.json` | `{schema_version:1, next_batch_seq, last_success_at, last_error, backoff_until, rejected:null\|{batch_seq, code}}` |
| `outbox/<seq6>.json` | `{schema_version:1, batch_seq, batch_uuid, idempotency_key, body}`. `body` is the exact HTTP batch body, including content snapshots |
| `acks.jsonl` | one line per acknowledged item: `{"t":"doc","path","sha256","revision","batch_id","batch_seq","acked_at"}` or `{"t":"req","source_key","batch_id","batch_seq","acked_at"}` |
| `rejected/<seq6>.json` | outbox file plus `{error}` for permanent 4xx responses |
| `sync.lock` | exclusive-create lock with the task-record process-space takeover rules (`lockProcessSpace` and `sameProcessSpace` are already exported) |

**Pending rules:**
- A document is pending when its current raw sha256 differs from the latest acknowledged sha256 for that path, meaning the last `doc` line for the path in file order, or when there is no ack. An A→B→A change therefore re-sends A, and the server's dedupe against the latest revision creates revision 3.
- A request is pending when its `source_key` has no `req` line.
- Files over 2 MiB are `blocked`. They are listed in status and in `sync verify` (exit 1) and never uploaded silently.
- Upload ignores `*.lock`, `*.lock.break`, `*.takeover` and `*.tmp`.

**Batch key:** `sha256("kordrun-batch-v1\n" + audit_id + "\n" + machine_id + "\n" + batch_seq + "\n" + batch_uuid + "\n" + sha256(canonical items))`. `batch_uuid` is `randomUUID()`. Both are written into the outbox before sending, so two batches never share a key.

**Procedure:**
1. Take `sync.lock`.
2. For each outbox file in ascending sequence: if its `batch_seq` already appears in `acks.jsonl`, unlink it; otherwise send it verbatim.
3. If the outbox is empty, compute the pending set and build at most one batch: documents first (non-record paths, then `records/` ascending), then requests. Each batch holds at most 200 documents, 5000 requests and 16 MiB.
4. Write the outbox file (tmp, fsync, rename).
5. Write `state.next_batch_seq + 1` (tmp, fsync, rename).
6. Send.
7. On 200: append all `doc` and `req` acks in one write plus fsync, unlink the outbox file, update `last_success_at`, then repeat from step 3.
8. On a network error or 5xx: keep the outbox file and back off.
9. On a permanent 4xx: move the file to `rejected/`, set `state.rejected`, and stop automatic sync for the task. Explicit `runtime sync <task-dir>` clears `rejected` and builds a fresh batch, with a new sequence and UUID.

**Restart sequence number:** `next_batch_seq = max(state.next_batch_seq, highest outbox/rejected seq + 1, highest acked batch_seq + 1)`.

**Crash windows and recovery:**

| Crash point | Recovery |
|---|---|
| (a) before the outbox rename | nothing was sent; the next run builds a new batch |
| (b) after the outbox write, before send | resent verbatim |
| (c) after the server commit, before acks | the verbatim resend gets `replayed` with the stored result; acks are appended |
| (d) after acks, before the unlink | step 2 finds the `batch_seq` in the acks and unlinks the file |
| (e) torn last ack line | the line is ignored, which turns into case (c) |
| (f) file changed after the snapshot | the latest ack is the snapshot hash, which differs from the current hash, so the file is pending again |
| (g) crash between outbox and state writes | the restart rule prevents reusing a sequence number |

`KORDRUN_TEST_SYNC_EXIT_AFTER` takes `outbox`, `send` or `ack` and drives cases (b), (c) and (d) in tests.

### 5.3 Tree-aware binding and capture (M2)

`agent-audit.mjs` is unchanged (B1). For opted-in projects (I2):

- **`prepare`** creates no `.kordrun/` scratch and no project store in the checkout. Scratch for opted-in tasks is `<store>/projects/<id>/scratch/`. I2 confirms every reader of `scratch_dir`. The `.git/info/exclude` append stays, because it is not in the working tree.
- **`bindPortable`** uses `audit-sync.bindCentral(files, taskPath, sessionId)`:
  - It validates the task in the tree and the branch on `repoRoot`.
  - It writes `bindings/<sha256(session)[:24]>.json` = `{schema_version:1, session_id, task_path, worktree_key, bound_at}` atomically.
  - It writes `worktrees/<sha256(pathKey(repoRoot))[:24]>.json` = `{project, registered_at}`.
  - It registers the project and session in an existing user collector store, exactly as today.
- **`captureHook`**, when the checkout's own store has no binding:
  - It resolves `sync_dir` through `audit-central-config` (no project config is loaded) and looks up the worktree registration and binding.
  - It reads `task.json` and the recorded profiles from the tree, then runs `normalizeHook(repoRoot, payload)`.
  - It delivers to the user collector store if that store knows the project, otherwise it appends to `capture/<YYYY-MM-DD>.jsonl` with fsync.
  - An invalid central file means the event is not captured, with the standard stderr line.
- **Telemetry upload** reads the user store (read-only) and `capture/`.

### 5.4 Status (minor 3)

- `kordrun status` prints the "audit sync" section only when the central settings file exists or a sync store `layout.json` exists. Otherwise its output is byte-identical to today.
- `runtime sync status` and `runtime sync verify` report `blocked` files (minor 4).

### 5.5 Entry points (M4)

- The legacy `start-task.mjs` CLI refuses opted-in projects with exit 3 and `{"kind":"kordrun-precondition","code":"audit-central-unsupported"}`, writing nothing.
- The skill and doc changes for opted-in tasks are an I2 deliverable (§9, §10). Each file gets a block delimited by `<!-- kordrun:central-audit -->` … `<!-- /kordrun:central-audit -->`:

| File | Opted-in behavior required |
|---|---|
| `plugin/skills/task/SKILL.md` and `plugin/skills/bug/SKILL.md` | read `audit.storage` from the start/resume output; write every task file under `audit.audit_dir` (absolute), never in the checkout |
| `plugin/skills/follow-up/SKILL.md` | same; follow-up files go under `audit_dir/follow-ups/Fnnn/` |
| `plugin/skills/commit/SKILL.md` | `runtime report` writes into the store; stage no `tasks.root` path except `<tasks.root>/<task-id>.md` written by `runtime summary --write`; no audit-only commits |
| `plugin/skills/ci/SKILL.md` | no audit-only commits; check `runtime sync status` before reporting the outcome |
| `plugin/skills/test/SKILL.md` | `verify run` evidence goes to the store automatically; nothing to stage |
| `plugin/docs/OUTCOMES.md` | numbered outcome reports and their records live in the store; the optional summary is the only repository file |
| `plugin/docs/AUDIT.md`, `WORKFLOW.md`, `FOLLOW_UP.md` | the store location, `audit_dir`, `runtime sync` / `sync status` / `sync verify` / `summary`, offline behavior, the generated-views note |

## 6. Configuration (replaces plan 002 §6)

**Opt-in:** committed config v3 `audit: {storage, summary}`, unchanged.

**Central settings file (B1):**
- File: `audit-central.json`.
- Location: `KORDRUN_AUDIT_CENTRAL_FILE` (absolute) if set, otherwise `%APPDATA%\Kordrun\audit-central.json`, or POSIX `$XDG_CONFIG_HOME/kordrun/audit-central.json` (default `~/.config/kordrun/`).
- Under the test guard (`KORDRUN_REQUIRE_OVERRIDES` or `DAYFLOW_REQUIRE_OVERRIDES`) the default location is ignored.
- Rules: strict JSON, at most 64 KiB, a regular file (not a link) outside every repository; unknown keys and `null` are errors (`ERR_KORDRUN_AUDIT_CENTRAL_INVALID`, labels only, never values). An absent file is not an error.

```json
{ "schema_version": 1,
  "sync_dir": "<abs>", "credential_dir": "<abs>", "service_url": "http://127.0.0.1:4330", "ca_file": "<abs>",
  "service":  { "listen_host": "127.0.0.1", "listen_port": 4330, "tls_cert_file": "<abs>", "tls_key_file": "<abs>" },
  "database": { "host": "<host>", "port": 5432, "name": "<db>", "schema": "kordrun_audit", "sslmode": "verify-full",
                "ca_file": "<abs>", "app_user": "<role>", "app_password_file": "<abs>",
                "migrator_user": "<role>", "migrator_password_file": "<abs>" } }
```

- Every key except `schema_version` is optional.
- `sync_dir` precedence: `KORDRUN_AUDIT_SYNC_HOME`, then the file, then the default (`%LOCALAPPDATA%\Kordrun\audit-sync` or `$XDG_DATA_HOME/kordrun/audit-sync`).
- `credential_dir` precedence: the file, then the default (`%APPDATA%\Kordrun\credentials` or `$XDG_CONFIG_HOME/kordrun/credentials`).
- Under the test guard there are no defaults.

**Module `tools/workflow/audit-central-config.mjs`** (I2; dependency-free; not a collector app file; it may import read-only helpers from `machine-local.mjs` without changing it). Exports:
- `CENTRAL_FILE_ENV`, `SYNC_HOME_ENV`, `AUDIT_CENTRAL_INVALID`;
- `centralFileLocation({platform, env, home})`;
- `readCentralFile(path, {repositoryRoot, platform})`;
- `resolveAuditCentral({env, platform, home, repositoryRoot, flags}) -> { file:{path|null, source}, sync_dir, credential_dir, service_url, ca_file, service:{...}, database:{...} }`, with every leaf `{value, source}`;
- `readSecretFile(path, {platform})`: the password-file rules of plan 002 §6, also used for credential files.

**Who reads it:** the runtime (`audit-sync`, the hook, `kordrun status`) and `service/lib/config.mjs`.

**Collector unchanged:**
- `machine-local.mjs`, `agent-audit.mjs` and every other collector app file (`audit-store.mjs`, `claude-settings.mjs`, `collector.mjs`, `collector-windows.mjs`, `config-json.mjs`) stay byte-identical. The v1 `machine.json` is unchanged.
- **Collector identity equality test** (`tests/audit-invariants.test.mjs`):
  - It asserts `collectorVersion()` over `COLLECTOR_APP_FILES` equals a constant pinned from main `77db725`.
  - When `git cat-file -e 77db725` succeeds, it also recomputes the identity from `git show 77db725:tools/workflow/<file>` and checks that `git diff --quiet 77db725 -- <the seven files>` passes.

**Owner dev file** for local real-PostgreSQL runs:
- A separate file, for example `%APPDATA%\Kordrun\audit-central.kordrun-dev.json`, and on WSL `~/.config/kordrun/audit-central.kordrun-dev.json` with password files at mode 0600.
- Point the test variable `KORDRUN_TEST_PG_CENTRAL_FILE` at it. This replaces `KORDRUN_TEST_PG_MACHINE_FILE`.

```json
{ "schema_version": 1,
  "database": { "host": "<db-host>", "port": <port>, "name": "kordrun_dev",
                "sslmode": "verify-full | require | disable", "ca_file": "<abs, only for verify-full with a private CA>",
                "migrator_user": "kordrun_migrator", "migrator_password_file": "<abs, outside any repository>",
                "app_user": "kordrun_app", "app_password_file": "<abs, outside any repository>" } }
```

## 7. Verification design (amended sections)

### 7.1 Harness (amended)

- **Admin client:** `pg`, loaded only by `tests/pg-harness.mjs` through `createRequire(join(repoRoot, 'service', 'package.json'))('pg')`, with a computed path and the environment scrubbed with `/^PG/i` first. When it is missing: skip, or fail under `KORDRUN_TEST_PG=require`.
- **Mode selection:** `KORDRUN_TEST_PG_CENTRAL_FILE` selects supplied mode. Otherwise cluster mode, as before.
- **Supplied mode:**
  - It refuses the name `kordrun` before connecting.
  - After connecting it asserts `SELECT current_database() <> 'kordrun'`, aborting with nothing created otherwise.
  - Service children get `KORDRUN_AUDIT_CENTRAL_FILE=<dev file>` plus `--schema` and `--listen-port`.
  - Runtime clients get their own temporary central file (`sync_dir`, `credential_dir`, `service_url`) under the test guard.
- **Schemas:** per test file, not per run: `kordrun_test_<12 hex>`, created at file start and dropped in `after()`, in `finally` and in exit handlers. The 24-hour stale sweep stays. The schema-derived migration lock key lets files run concurrently.
- **Cluster mode on Windows:**
  - initdb and pg_ctl run with explicit `-D <dir>` and an environment with every `/^PG/i` variable removed. This covers the `PGDATA`, `PGROOT`, `PGBIN` and possibly `PGUSER`/`PGPASSWORD` the image may set.
  - `port`, `listen_addresses = '127.0.0.1'` and `unix_socket_directories = ''` are appended to `postgresql.conf` before `pg_ctl start -w -D`, instead of being passed through `-o`.
- **Preconditions** gain:
  - "app role cannot CREATE in schema public". On failure: "The app role can create objects in schema public (PostgreSQL 13/14 default); as the owner of schema public run: REVOKE CREATE ON SCHEMA public FROM PUBLIC;"
- **Denial tests** run inside the per-file audit schema, plus the `public` check above.

### 7.2 Tests (replaces the plan 002 list)

**No PostgreSQL needed:**

| File | Coverage |
|---|---|
| `tests/audit-service-unit.test.mjs` | dependency-free service modules; `mapDbError`; the scrub list; servername only for host names; token format; validation; `documentKind`; path-rule agreement (`service/lib/validate.mjs` uses the same `pathOK` function object as `audit-hash.mjs`, plus a vector table) |
| `tests/audit-config.test.mjs` | config v3; `audit-central.json` rules, location, precedence and test guard; `readSecretFile` |
| `tests/audit-invariants.test.mjs` | collector identity equality; the source scan (§5.1); the skill blocks (each §5.5 file has its marker block containing `audit_dir` or the commit/ci rules named there); the `pg` import scan: no file in the root tarball's file list contains a static `from 'pg'`, `import('pg')` or `require('pg')`, and only `tests/pg-harness.mjs` contains `createRequire(` combined with `service` |
| `tests/audit-sync.test.mjs` | the fake service; every §5.2 crash window; A→B→A; request acks; `rejected` handling; blocked oversize files; `listBranchTasks` and the other `tasks.root` scanners ignore `<tasks.root>/<id>.md` (minor 9); the conditional status section; `audit-task-not-local`; `audit-sync-unavailable` |
| `tests/audit-optout.test.mjs` | as in plan 002, plus `kordrun status` byte-identical without central settings |

**Existing tests extended (M6):**
- `tests/package.test.mjs`:
  - the root tarball has no `service/` and no `node_modules`;
  - no dependency fields and no lifecycle scripts;
  - it installs offline from an empty cache with `--ignore-scripts`;
  - the `service/package.json` pin, privacy, lockfile and no-scripts checks from plan 002.
- `tests/release.test.mjs`: the release tarball, including its embedded plugin and collector files, has no `service/` path and no `pg` import.

**Real PostgreSQL:**
- `audit-schema.test.mjs`: as before, plus `role_checks` including `app-no-create-public`.
- `audit-service.test.mjs`: as before, without search.
- `audit-e2e-feature.test.mjs`: project A runs the feature task and follow-up through the entry-point table, the outage and restart, crash windows (b)–(d) and replay; then complete retrieval with no duplicates, including the A→B→A view case.
- `audit-e2e-bug.test.mjs`: project B runs the bug task, plus a minimal project A for cross-project denial; hook capture with and without a user collector store; clean repositories.

**Clean-repository assertion (M2):** in each fixture repository after the opted-in runs:
- `git status --porcelain --ignored --untracked-files=all` lists only `<tasks.root>/<task-id>.md` lines (where a summary was written);
- `.kordrun/` and `.dayflow/` do not exist;
- the plan 002 hash scan also passes.

**Entry-point table (M4):** the e2e runs the runtime commands behind each entry point. Live slash commands are not run.

| Entry point | Runtime commands run by the e2e |
|---|---|
| `/kordrun:task` | `runtime start <slug> --prompt-file <f> --workflow feature`; `runtime bind <task> --session <id>`; `runtime hook` (synthetic payload on stdin); `runtime dispatch-profile`; `runtime record --input` (route, batch of dispatch/checkpoint events, result); `runtime resume` (new process, service down) |
| `/kordrun:bug` | `runtime start … --workflow bug`; `bind`; `hook`; `record` (route lightweight, bug-investigator, test-writer, implementer dispatches and results); `resume` |
| `/kordrun:follow-up` | `runtime resume`; `record` follow-up open; route for scope F001; dispatch and result; outcome for F001; follow-up close |
| test skill | `runtime verify run <task> --decisions <f> --shell <s>` (a config v3 command running `node -e`) |
| commit skill | `runtime report <task>` (into the store); `runtime summary <task> --write`; `runtime delivery-context <task>`; `git commit` of code and the summary only |
| ci skill | `runtime ci-readiness <task> --input <saved bundle fixture>`; outcome `record` with `outcomes/NNN` |
| status and verification | `runtime sync <task>`, `runtime sync status`, `runtime sync verify <task>`, `kordrun status` |

### 7.3 Scoped checks (updated)

- **Fast:**
  `node --test tests/audit-service-unit.test.mjs tests/audit-config.test.mjs tests/audit-invariants.test.mjs tests/audit-sync.test.mjs tests/audit-optout.test.mjs tests/package.test.mjs tests/release.test.mjs`
- **Local real PostgreSQL** (after `npm ci --ignore-scripts --prefix service`):
  `KORDRUN_TEST_PG=require KORDRUN_TEST_PG_CENTRAL_FILE=<dev file> node --test tests/audit-schema.test.mjs tests/audit-service.test.mjs tests/audit-e2e-feature.test.mjs tests/audit-e2e-bug.test.mjs`
- **Regression sample:**
  `node --test tests/config-runtime.test.mjs tests/batch-record.test.mjs tests/machine-local.test.mjs tests/config-v2.test.mjs tests/historical-resume.test.mjs tests/legacy-capture.test.mjs tests/legacy-cli.test.mjs tests/plugin.test.mjs tests/plugin-install.test.mjs tests/collector-version.test.mjs tools/workflow/agent-audit.test.mjs`
- Then `npm run validate && npm run test:shards`. At code-final, `npm run check` once on Windows and once on WSL. Hosted CI via `ci wait --timeout-minutes 45`.

## 8. CI (amended)

- **Linux:** as in plan 002: `npm ci --ignore-scripts --prefix service`, locate the binaries, `KORDRUN_TEST_PG=require`, timeout 40.
- **Windows shards:**
  - The `npm ci` and locate steps run with `if: ${{ matrix.shard != 1 }}`. `KORDRUN_TEST_PG: require` is set on all shards.
  - `scripts/test-shards.mjs` gets an exported `SERVICE_FILES` set, and `check` fails if any of those files is assigned to shard 1.
  - The timeout stays at 15 minutes.
- **Assignment** (estimated seconds; Windows estimates raised):

| Shard | Files added | Estimated wall time |
|---|---|---|
| 1 | `audit-sync` 60, `audit-optout` 90, `audit-config` 5, `audit-invariants` 20, `audit-service-unit` 5 | ≈ 397 s (longest file 377 s) |
| 2 | `audit-e2e-feature` 420 | ≈ 420 s |
| 3 | `audit-service` 240, `audit-schema` 90 | ≈ 446 s |
| 4 | `audit-e2e-bug` 300 | ≈ 379 s, plus packaging |

T1 records measured times after the first hosted run and rebalances.

## 9. Slices and ownership (replaces plan 002 §9)

**I1:** `service/**` only.

**I2:**
- New: `tools/workflow/task-files.mjs`, `audit-central-config.mjs`, `audit-hash.mjs` (hashes plus `pathOK` and transient-file rules; delivered first), `audit-sync.mjs`, `docs/workflow-config/project-config.v3.schema.json`.
- Edit:
  - `plugin-runtime.mjs`, `task-record.mjs`, `start-task.mjs`, `audit-report.mjs`, `project-context.mjs`, `config-schema.mjs`, `config-loader.mjs`;
  - the deps consumers, only if they bypass deps;
  - `tools/workflow/validate.mjs`;
  - `scripts/plugin-package.mjs`: runtime list += `task-files.mjs`, `audit-central-config.mjs`, `audit-hash.mjs`, `audit-sync.mjs`; assets += the v3 schema;
  - `tools/cli/main.mjs` and `lifecycle.mjs`: the conditional status section only;
  - the §5.5 plugin skills and docs.
- Forbidden: every collector app file.

**T1:**
- New: `tests/pg-harness.mjs` and the nine files in §7.2.
- Edit: `tests/package.test.mjs`, `tests/release.test.mjs`, the `package.json` test list, `scripts/test-shards.mjs`, `.github/workflows/workflow-tools.yml`, and existing list-enumerating tests.

**Docs drafter:** §11.

**Coordinator:** the audit.

**Interfaces:**
- From plan 002 §9, unchanged: the HTTP API and credential file.
- Replaced or added: `resolveAuditCentral` and `readSecretFile` (§6), `taskFiles` and `centralTaskFiles` (§5.1), `bindCentral` (§5.3), `syncStatus({syncDir})`, and `audit-hash.mjs` (`sha256Raw`, `sha256Utf8Lf`, `isUtf8`, `pathOK`, `isTransientAuditFile`).

## 10. Acceptance criteria (complete, renumbered; replaces plan 002 §10)

1. **Roadmap:** the order is 11, 12, 10, 13 (plan 002 §2), step numbers are unchanged, and a step 11/12 checklist exists.
2. **Migration template:** `0001` creates the plan tables (no search column), constraints, append-only triggers and grants in `{{schema}}` for `{{app_role}}`. Template checksums are recorded, and the lock key is derived from the schema name.
3. **Migrate command:** `migrate [--status]` behaves as in plan 002 criterion 3. `role_checks` includes `app-no-create-public`, and no settings are printed.
4. **Denials:** inside the audit schema the app role gets 42501 on DDL, UPDATE, DELETE and TRUNCATE. The triggers block the migrator (P0001). The app role cannot CREATE in schema `public` (precondition, or a `role_checks` failure).
5. **Service startup refusals:** as in plan 002 criterion 5.
6. **Credentials:** as in plan 002 criterion 6.
7. **Batch validation:** as in plan 002 criterion 7. Path rules come from the shared `audit-hash.mjs`, and the agreement test passes.
8. **Replay:** as in plan 002 criterion 8.
9. **Revisions and immutability:** as in plan 002 criterion 9.
10. **Project boundaries:** 403 for a project mismatch, 404 for another project's task, on every route.
11. **Retrieval:** startup, resume index, records, raw documents with hashes, report and deterministic export work against real PostgreSQL. There is no search.
12. **Stored values:** as in plan 002 criterion 12.
13. **Logs:** as in plan 002 criterion 13.
14. **`pg` client:** a private package with `pg` pinned exactly and a lockfile, installed with `npm ci --ignore-scripts`; only `lib/db.mjs` imports `pg`.
    - The `/^PG/i` scrub runs in the bin script, in `db.mjs` and in harness children, and the password is always supplied.
    - The isolation test passes.
    - Errors are mapped with no leakage.
    - `servername` is set only for host names.
    - Both TLS modes work in cluster mode.
15. **Configuration:** config v3 validates and v1/v2 are unchanged. `audit-central.json` validates with the location, precedence, test guard and secret-file rules of §6.
16. **Collector identity:** collector app files and the v1 machine file are byte-identical to main `77db725`. The identity test passes.
17. **Task-file abstraction:** every §5.1 call site uses `taskFiles`. `deps.root` stays the repository. The source-scan test passes with its exact allowlist.
18. **Opted-in runtime:** every command in the §7.2 entry-point table works for opted-in projects with the service down, writes only under the sync store, and keeps its exit codes and existing stdout apart from the `audit_sync` field or stderr line.
19. **Tree-aware binding and capture:** in both fixture repositories, `git status --porcelain --ignored --untracked-files=all` shows only summaries, and neither `.kordrun/` nor `.dayflow/` exists.
20. **Sync bookkeeping:** the pending rule, batch key, outbox, `doc` and `req` acks and rejection handling of §5.2 hold. Crash windows (a)–(g) recover without loss or duplicates. A→B→A produces three revisions.
21. **Automatic sync and status:** automatic sync is bounded and never fails a command. `runtime sync status` and `sync verify` show pending, rejected and blocked items. The `kordrun status` section appears only when central settings or a store exist.
22. **Resume:** resume after a process restart works from the local store. A missing local copy gives exit 3 `audit-task-not-local`. A missing sync dir gives `audit-sync-unavailable`, with nothing written.
23. **Summary:** as in plan 002 criterion 20. Scanners ignore the summary file.
24. **Skills and legacy CLI:** the §5.5 skill and doc blocks exist with the required rules (invariants test). The legacy start-task CLI refuses opted-in projects with exit 3 `audit-central-unsupported`. The final report states that live slash commands and Claude permission prompts for writes under `audit_dir` remain untested (pilot).
25. **Non-opted-in projects:** byte-for-byte unchanged, including `kordrun status`.
26. **Test data safety:** no connection to `kordrun` (name check before connecting, `current_database()` check after). Per-test-file `kordrun_test_<hex>` schemas are always dropped. Tests read only their own files (`KORDRUN_AUDIT_CENTRAL_FILE`, `KORDRUN_TEST_PG_CENTRAL_FILE`, `KORDRUN_MACHINE_FILE`, under the guard) and never print settings. The export contains no secrets.
27. **Real-PostgreSQL coverage:** the four real-PostgreSQL files run in both required checks (cluster mode, require). Locally they run in supplied mode or skip with a reason. Precondition messages follow §7.1.
28. **Packaging:** the root tarball (zero dependencies, no lifecycle scripts, installs offline from an empty cache) and the release tarball contain no `service/`, no `node_modules` and no static `pg` import. Only `tests/pg-harness.mjs` loads `pg`, by computed path. The plugin artifact includes the four new runtime modules and the v3 schema, and its import scan passes.
29. **Docs:** §11 is done, including the pilot sequence.
30. **Untouched:** collectors, collector services and audit history are unchanged. No machine service is installed.
31. **Delivery:** one PR against main with both required checks passing on the final head.

## 11. Documentation (amended)

**The docs drafter owns:**
- the new `docs/AUDIT_BACKEND.md` (plan 002 content, amended):
  - `audit-central.json` replaces the machine file v2;
  - the generated views `status.md` and `agents/execution.md` are captured only as they were at sync time; records are authoritative, and intermediate view states are not part of the "complete retrieval" claim;
  - the `REVOKE CREATE ON SCHEMA public FROM PUBLIC` note for PostgreSQL 13 and 14;
  - blocked oversize files;
  - no search until step 14;
  - no cross-machine resume until step 13.
- README, AGENTS.md, CLAUDE.md, USER_WORKFLOWS.md, AGENT_AUDIT.md (the collector and `machine.json` are unchanged).
- WORKFLOW_CONFIG_CONTRACT.md: section 18 for v3, and a new section for `audit-central.json`. Section 5 is unchanged.
- CONFIG_LOADER.md, CI.md (shard-1 exclusion, `npm ci` on shards 2–4, require mode), WORKFLOW_AUDIT_RECORDS.md, the roadmap.

**I2 owns** the plugin skills and docs (§5.5).

**Pilot sequence** (documented exactly):
1. In a checkout at the merged main commit: `npm ci --ignore-scripts --prefix service`
2. Create `%APPDATA%\Kordrun\audit-central.json` (POSIX `$XDG_CONFIG_HOME/kordrun/audit-central.json`) with `schema_version` 1 and `database` holding `"name": "kordrun"`, the two users and the absolute password file paths. Leave `machine.json` unchanged.
3. `node service/bin/kordrun-audit.mjs migrate --status`. All `role_checks` must pass; apply the documented REVOKE if `app-no-create-public` fails.
4. `node service/bin/kordrun-audit.mjs migrate`
5. `node service/bin/kordrun-audit.mjs migrate --status` (nothing pending)

## 12. Risks (amended)

- **Changed:** the collector-identity risk is now mitigated by a separate settings file plus an equality test.
- **Changed:** the root-split risk is bounded by the abstraction plus the source scan, but I2's load is high. It covers runtime, config, CLI status and skills. If I2 overruns, the coordinator can move the §5.5 skill files to the docs drafter with the same acceptance checks.
- **Added:** if an owner or user has `PG*` variables set, the scrub removes them inside the service and harness only, intentionally.
- **Added:** hook capture now depends on a valid `audit-central.json` for opted-in checkouts. An invalid file loses those events, with a stderr line.
- **Other risks:** as in plan 002 §12, without the search and hydration items.

## 13. Owner actions (amended; no open questions)

1. Create the dev file of §6 and point `KORDRUN_TEST_PG_CENTRAL_FILE` at it. This replaces the plan 002 machine-file action.
2. On `kordrun_dev`, the plan 002 grants, plus the `public`-schema REVOKE if the server is PostgreSQL 13 or 14.
3. Choose `sslmode`, and supply the CA file if the certificate is privately issued.
4. Run `npm ci --ignore-scripts --prefix service` once per host.

## 14. Uncertainties (amended)

- The plan 002 §14 call-site items are now required work in §5.1.
- Still open:
  - the dispatch `profile` field names for the model/effort columns;
  - the readers of `scratch_dir` for opted-in tasks;
  - the exact `pg` fallback and pgpass behavior in the pinned version. The scrub makes this non-critical; I1 confirms.
  - whether the Windows image sets `PGUSER`/`PGPASSWORD`. It is handled either way by the scrub.

Relevant paths:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\agents\002-planner-result.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\agents\004-critic-result.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\decisions\003-critique-dispositions.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.mjs (line 33, app file list)
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\ (task, bug, follow-up, commit, ci, test)
- c:\Users\mmiha\Programming\kordrun\plugin\docs\ (AUDIT, WORKFLOW, FOLLOW_UP, OUTCOMES)
