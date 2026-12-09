# Documentation drafter (D016, W-docs, new, DRAFT mode, read-only)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping. Request: prompts/001.md (item 4: update the
user guide with the default flow and the command for opting into the full one). Plan: agents/005-planner-revision-result.md.
Decisions: decisions/002-implementation-join.md (J1-J9; note J8 added `verification-not-checked` and the
`verification_checked` output field to ci wait after the docs pass in agents/011-impl-a-docsync-result.md).

Inspect the final behavior (tools/workflow/task-record.mjs, verify-run.mjs, ci-wait.mjs, process-runner.mjs,
ci-readiness.mjs, plugin-runtime.mjs help) and every changed doc: plugin/docs/{WORKFLOW,AUDIT,FOLLOW_UP}.md,
plugin/skills/*/SKILL.md, plugin/agents/*.md, plugin/README.md, docs/USER_WORKFLOWS.md, README.md, AGENTS.md,
CLAUDE.md, docs/CONFIG_LOADER.md, docs/WORKFLOW_CONFIG_CONTRACT.md, docs/WORKFLOW_PLATFORM_ROADMAP.md.
Check: accuracy against code; AGENTS.md and CLAUDE.md consistency; the user guide states the default
lightweight flow and the exact opt-in command for the full workflow; no claim of live acceptance; minimum
runtime and approval boundary stated; nothing planned is described as delivered. Return an exact proposed
patch (unified diff or old/new text blocks per file) limited to necessary corrections, each with a reason.
Do not edit files.
