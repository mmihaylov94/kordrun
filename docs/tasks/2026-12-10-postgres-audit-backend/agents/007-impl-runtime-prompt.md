# Implementer brief I2 (D007, W-impl-runtime, kordrun:implementer) — root runtime, config, sync, skills

Task: docs/tasks/2026-12-10-postgres-audit-backend (branch feat/2026-12-10-postgres-audit-backend; do not commit, push or
switch branches). Plan: docs/tasks/2026-12-10-postgres-audit-backend/plan/README.md (002 plus revision 005; draft 001 §7
for the store layout, triggers, summary content and status details that 002/005 keep by reference).

## Order (another implementer depends on step 1)
1. FIRST, write `tools/workflow/audit-hash.mjs` (`sha256Raw`, `sha256Utf8Lf` (sha256-utf8-lf-v1: valid UTF-8 text with
   CRLF normalized to LF; null when not UTF-8 — match task-record.mjs's existing algorithm exactly and reuse/export it so
   both agree), `isUtf8`, `pathOK` (moved from task-record.mjs, which then imports it), `isTransientAuditFile`) and
   `tools/workflow/audit-central-config.mjs` (revision §6: `CENTRAL_FILE_ENV`, `SYNC_HOME_ENV`, `AUDIT_CENTRAL_INVALID`,
   `centralFileLocation`, `readCentralFile`, `resolveAuditCentral`, `readSecretFile`). Both dependency-free. The service
   implementer imports them.
2. Config schema v3 (`audit: {storage, summary}`) in config-schema.mjs/config-loader.mjs/project-context.mjs and
   `docs/workflow-config/project-config.v3.schema.json`; v1/v2 resolve byte-identically.
3. `tools/workflow/task-files.mjs` and the call-site migration of revision §5.1 (every listed call site; `deps.root`
   stays the repository; behavior unchanged by construction when auditRoot === repoRoot).
4. `tools/workflow/audit-sync.mjs`: store layout (draft §7 + revision §5.2), `centralTaskFiles`, `bindCentral`, tree-aware
   capture (§5.3), bookkeeping/outbox/acks/crash windows/backoff (§5.2), automatic bounded sync triggers and the
   `audit_sync` output field, `runtime sync <task-dir>`, `runtime sync --all`, `runtime sync status`, `runtime sync verify
   <task-dir>`, `runtime summary <task-dir> [--write]` and the automatic summary after outcome records when
   `audit.summary` is true, `syncStatus({syncDir})`, `audit-task-not-local`, `audit-sync-unavailable`,
   `KORDRUN_TEST_SYNC_EXIT_AFTER` test hook. Telemetry rows read-only from the user collector store and `capture/`.
   HTTP client with node:http/https only.
5. Legacy start-task CLI refusal `audit-central-unsupported` (exit 3) for opted-in projects; `prepare` writes nothing in
   the checkout for opted-in projects.
6. `kordrun status` audit-sync section only when the central file or a sync store layout exists (tools/cli/main.mjs,
   lifecycle.mjs).
7. `scripts/plugin-package.mjs` runtime list += task-files.mjs, audit-central-config.mjs, audit-hash.mjs,
   audit-sync.mjs; assets += v3 schema. `tools/workflow/validate.mjs` if it enumerates files.
8. Plugin skills/docs blocks of revision §5.5 with the `<!-- kordrun:central-audit -->` markers.

## Ownership (exclusive)
New: tools/workflow/task-files.mjs, audit-central-config.mjs, audit-hash.mjs, audit-sync.mjs,
docs/workflow-config/project-config.v3.schema.json. Edit: tools/workflow/plugin-runtime.mjs, task-record.mjs,
start-task.mjs, audit-report.mjs, project-context.mjs, config-schema.mjs, config-loader.mjs, validate.mjs (and deps
consumers only if they bypass deps), scripts/plugin-package.mjs, tools/cli/main.mjs, tools/cli/lifecycle.mjs,
plugin/skills/{task,bug,follow-up,commit,ci,test}/SKILL.md, plugin/docs/{AUDIT,WORKFLOW,FOLLOW_UP,OUTCOMES}.md.
FORBIDDEN (byte-identical to main 77db725): tools/workflow/machine-local.mjs, agent-audit.mjs, audit-store.mjs,
claude-settings.mjs, collector.mjs, collector-windows.mjs, config-json.mjs. Not yours: service/**, tests/**,
package.json, .github/**, docs/*.md (docs drafter), scripts/test-shards.mjs.

## Non-negotiables
- Projects that do not opt in: byte-identical behavior, outputs and files; no sync-store reads/writes, no network.
- Opted-in: no file in the checkout except `<tasks.root>/<task-id>.md` when summaries are on; no .kordrun/.dayflow.
- Automatic sync never changes exit codes or existing stdout; bounded (2 s connect, 10 s total), backoff respected.
- Never print or record credentials, the service URL host, settings values or machine-local paths in audit records.

## Verification you run
Focused existing tests touched by your edits, one file at a time, and only in your own process (the test writer runs no
shared suites concurrently with you; coordinate through the coordinator): for example
`node --test tests/config-runtime.test.mjs`, `tests/batch-record.test.mjs`, `tests/config-v2.test.mjs`,
`tests/historical-resume.test.mjs`, `tests/legacy-cli.test.mjs`, `tests/legacy-capture.test.mjs`, `tests/plugin.test.mjs`,
`tools/workflow/agent-audit.test.mjs`. New committed tests are written by W-tests; you may add none under tests/.
Report: files changed, call sites migrated, deviations with reasons, focused test results (exact command and counts),
unverified items.
