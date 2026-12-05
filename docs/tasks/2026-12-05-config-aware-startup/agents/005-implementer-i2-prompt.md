# D005 — implementer I2 (new) — recorder, report, bind, fingerprint, packaging

Task: docs/tasks/2026-12-05-config-aware-startup (branch feat/2026-12-05-config-aware-startup).
Plan: agents/004-planner-resume-result.md (final, revision 2). Read §3 AC 5, 7, 9, 10, 12, 13,
§4 code map rows for your files, §5.4, §6 (record schema, settled interfaces, packaging) fully.
Request: prompts/001.md (scope only; do not re-plan).

Role: kordrun:implementer. Owned files (edit nothing else):
- tools/workflow/task-record.mjs
- tools/workflow/audit-report.mjs
- tools/workflow/agent-audit.mjs
- tools/workflow/fingerprint.mjs
- scripts/plugin-package.mjs

Implement exactly the settled interfaces in plan §6 for these modules, with defaults that keep
every existing caller and test behaving identically (tasksRoot='docs/tasks', exclude='docs/tasks').
Key points: config-resolution event type (stored-mode normalize, input-mode rejection with
"Configuration evidence is written only by the runtime.", explicit no-op stateFor branch, ledger
row and status line, Stage/Next when it is the only event type), initializeTask (task.json last,
own-file cleanup on failure), appendConfigResolution (supports adoptLegacy), configResolutions
(full verification incl. task_id/project_id consistency and NNN ordinal), latestConfigResolution
(verifies only the latest evidence; cheap for the hook), main(argv, cwd, {tasksRoot}); bindTask
tasksRoot; audit-report tasksRoot plumbing and generic safe-path validation; fingerprint exclude
option through safePath/manifest/validateManifest/compareManifests/main with hashFiles untouched;
plugin-package allowlist additions (config-loader/config-schema/config-json/project-context .mjs,
config-defaults.v1.json, docs/workflow-config/project-config.v1.schema.json, generated minimal
package.json) all inside contents before the digest, collision check, deterministic.

Constraints: no new dependencies; no process.env reads added; never write absolute paths into
audit files; keep existing record files readable. Do not edit tests (the test writer T1 owns
tests/); do not edit config-loader.mjs, workflow.test.mjs or the schema. I1 (another implementer)
owns plugin-runtime.mjs, start-task.mjs and new project-context.mjs and codes against your
interfaces; if you must deviate from a §6 signature, stop and report it instead.

Verification: you may run `node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs`
and quick ad-hoc node checks on your modules. Do not run `npm run check` or tests/ suites (shared
runner later). Report: changed functions/signatures, deviations, scoped results, limitations.
