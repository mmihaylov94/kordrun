# D014 documentation draft (W-docs, kordrun:docs-updater, DRAFT mode: read-only)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging`, repository c:\Users\mmiha\Programming\kordrun,
frozen snapshot S1 (commit 096eac8). Request: `prompts/001.md` item 5; plan R1/R2 (`agents/001-planner-result.md`,
`agents/004-planner-revision-result.md`, docs list in R2 section 4); decisions in `decisions/`.

Inspect the actual final behavior in the code (`bin/kordrun.mjs`, `tools/cli/*.mjs`, `scripts/release-pack.mjs`,
`tools/workflow/collector.mjs`, `scripts/plugin-package.mjs`, `package.json`, `.github/workflows/workflow-tools.yml`)
and return an exact proposed patch (unified diff or exact replacement blocks) for:
- `docs/USER_WORKFLOWS.md`: a new section for the packaged CLI with copyable commands: build (`npm run release:pack`),
  verify the tarball hash against the sidecar/CI line, first install (`npm install -g --offline <tgz>`), `kordrun
  init` (with `--telemetry` opt-in), `status`, `doctor`, `project register`, `report`, `service start|stop|status`,
  `check` -> `npm install -g` -> `update`, `rollback [--to]` and the printed CLI restore command, `recover`,
  `remove` then `npm uninstall -g kordrun`; an isolated trial block (temporary `KORDRUN_HOME`, `CLAUDE_CONFIG_DIR`,
  `KORDRUN_AUDIT_HOME`, `--task-name DayflowTest-...`, a non-default port, `KORDRUN_REQUIRE_OVERRIDES=1`) in both
  PowerShell and POSIX forms; exit codes; the trust anchor and its limits; why a real-account `init` refuses
  while a legacy `DayflowTokenCollector` or a schema 1 personal plugin exists (user decision Q4); that open Claude
  sessions keep the plugin copy they loaded; Linux: no background service (step 9). Replace the step 6 sentences
  that say automatic upgrade/rollback and CLI/collector packaging are later work.
- `docs/AGENT_AUDIT.md`: collector update/restore, F-05 version identity, `version-mismatch`, limits.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: step 7 progress paragraph and a step 7 checklist table in the step 6 style
  with status values `delivered (fixture-tested)`, `delivered (live-checked)`, `delivered (docs-reviewed)`,
  `pending: <exact gate>`; mark live/acceptance rows `pending: acceptance run` (the coordinator fills evidence links
  after the runs); the F-05 row in "Step 2 follow-up acceptance"; the header status line; "Next:" pointing at step 8.
- `README.md`, `AGENTS.md`, `CLAUDE.md`: keep consistent (AGENTS.md and CLAUDE.md change together), stating what
  is delivered and what is not (permission profiles step 8, Linux Mint service step 9, migration step 10,
  PostgreSQL 11-13, npm publication not planned), without claiming live or CI results.

Do not claim planned behavior as delivered; mark anything you could not confirm in the code. Do not edit files.
