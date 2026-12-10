# Planner brief (D001, W-planner, kordrun:planner, full route)

Task: docs/tasks/2026-12-10-postgres-audit-backend (feature, branch feat/2026-12-10-postgres-audit-backend,
unconfigured repository: no kordrun.config.json). Original request: prompts/001.md in the task directory. Read it
in full; it is the authority. Route: full by escalation (decisions/001-route-escalation.md).

Draft a bounded plan (you are read-only; return the plan as your report, the coordinator saves it as plan/001.md).

## Read first (only what you need)
- docs/WORKFLOW_PLATFORM_ROADMAP.md: "Target", "Audit storage decision — approved 2026-12-06", steps 10-17.
- AGENTS.md, CLAUDE.md, README.md (status lines), docs/CI.md (job layout, Windows shards), package.json (zero
  runtime dependencies; `private: true`; explicit `files` list; test list; scripts/test-shards.mjs assignment).
- tools/workflow/task-record.mjs (record schemas, hashing sha256-utf8-lf-v1, batches, locks, views),
  tools/workflow/plugin-runtime.mjs (commands, task-dir resolution, tasks.root checks), tools/workflow/project-context.mjs,
  tools/workflow/machine-local.mjs and docs/CONFIG_LOADER.md / docs/WORKFLOW_CONFIG_CONTRACT.md (machine-local file,
  precedence, schema versions, where an opt-in could live), tools/workflow/audit-report.mjs (report/export),
  tools/workflow/collector.mjs + docs/AGENT_AUDIT.md (telemetry rows, `central_sync: 'not configured'` in status),
  tools/cli/main.mjs + lifecycle.mjs (kordrun command surface), scripts/plugin-package.mjs (artifact file list) and
  scripts/release-pack.mjs (release inclusion list).
- The installed protocol docs under C:/Users/mmiha/.claude/skills/kordrun/docs/ (WORKFLOW.md, AUDIT.md,
  FOLLOW_UP.md, OUTCOMES.md) for what a task audit contains today.

## Facts the coordinator already established (do not re-derive)
- The package has no npm dependencies and must stay offline-installable with no lifecycle scripts. Node >= 22.
- Locally: Windows 11 host with no PostgreSQL; WSL2 Ubuntu 24.04 has only `postgresql-client-18` (psql), no server
  binaries (no initdb/postgres), and sudo needs a password. A local disposable server needs the user's action (question).
- GitHub runners (to be confirmed in CI): ubuntu-24.04 ships PostgreSQL server binaries (service stopped); windows-2025
  ships PostgreSQL with a PGBIN environment variable. Both required checks are `Workflow tooling checks (Linux)` and
  `Workflow tooling checks (Windows)` (aggregate over four shards).
- The owner's real server has database `kordrun`, owned by role `kordrun_migrator`; `kordrun_app` is the service role.
  Credentials and URLs must never appear in prompts, logs, audit records, test output or Git. The live pilot, historical
  import and vector search are out of scope (later roadmap stages); the existing Dayflow/WSL collectors and audit history
  must stay untouched.

## What the plan must settle
1. Roadmap reorder (request: "Update the roadmap to reflect the agreed order. Build and verify the backend first, then
   pilot it in Dayflow and a second project, then import existing history"): exact new step order/wording, keeping
   historical step references resolvable.
2. Database design: dedicated schema, versioned migrations with checksums, role grants (migrator owns DDL; app has only
   what it needs; runtime role cannot alter schema or UPDATE/DELETE evidence: privileges plus triggers), tables and stable
   identities (projects, machines if needed, tasks with a stable audit ID independent of repository paths, follow-ups,
   sessions, workers/agents, dispatches, requests/telemetry, documents and immutable revisions with original bytes,
   raw sha256 and the sha256-utf8-lf-v1 hash, records with event time vs recorded time, configured/requested/observed model
   and effort as separate columns, nullable token fields meaning unknown, ingestion batches with idempotency keys,
   corrections as appended revisions), full-text search scope, report/export queries.
3. PostgreSQL client choice. Propose and justify; the coordinator expects a zero-dependency in-repo wire-protocol client
   (SCRAM-SHA-256, TLS, extended query with parameters, bytea) unless you find a strong reason otherwise. List its tests.
4. Service: process, HTTP API (startup, resume, append batch, retrieval of records/documents, report, export), project-
   scoped API credentials (issuance, hashing, revocation, which role/command issues them), batch and hash validation,
   project boundary enforcement, bind/TLS policy, logging without secrets, machine-local configuration keys for DB
   connection (migrator and app separately; password file or environment, never in repo) and for clients (service URL,
   API credential file).
5. Offline sync in the runtime for opted-in projects: where the opt-in lives (project config vs machine-local; give a
   recommendation and the config-contract impact), durable local store outside the checkout (layout, fsync/atomicity,
   outbox, acknowledgements), how existing commands (start, resume, bind, record incl. batches, follow-up, report,
   verify, fingerprint exclusions, hooks) find an opted-in task whose audit is outside the repo, how the coordinator
   references such a task, upload triggers (after writes, explicit `sync`), retry/idempotency, pending uploads in status,
   restart recovery, outage behavior (never blocks the task), the optional one-file repository summary per task (path,
   content, link to the stable audit ID, covers follow-ups), and proof that non-opted-in projects are byte-for-byte
   unchanged.
6. Verification design with real PostgreSQL and disposable data: a test harness that creates a disposable cluster/database
   (initdb in a temp dir from a configured bin directory, or a supplied disposable server), two fixture projects, a feature
   task, a bug task and a follow-up through the supported runtime entry points, outage + restart, batch replay, complete
   retrieval without duplicates, cross-project denial, runtime-role DDL/overwrite denial, and no detailed audit folders in
   either fixture repo. How the tests are gated (skip with a reason when no PostgreSQL is available locally; CI must run
   them in both required checks), and the CI workflow change (Linux job, Windows shard assignment and time budget).
7. Docs to change (roadmap, README, AGENTS.md, CLAUDE.md, USER_WORKFLOWS.md, AGENT_AUDIT.md, CONFIG contract/loader,
   CI.md, a new backend doc with the migration command for the pilot, service start and local capture verification).
8. Slices and ownership for at most two implementers plus one test writer with disjoint files and settled interfaces
   (define the interfaces between slices precisely: module names, exported functions, HTTP routes and payloads, store
   layout), acceptance criteria (numbered, testable), exclusions, risks, and the scoped check commands.
9. Material questions for the owner (only ones that change interfaces or acceptance), each with your recommended answer.

Keep the plan compact but complete enough that implementers can work from it without re-planning. Do not implement.
