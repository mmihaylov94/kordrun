# D011 — docs updater (new) — DRAFT mode, read-only

Task: docs/tasks/2026-12-05-config-aware-startup. Mode: DRAFT. Do not edit any file. Return an exact
proposed patch (unified diff or exact old/new blocks per file) as your final report.

Inputs: request prompts/001.md ("Update the documentation and roadmap to distinguish delivered
behavior from remaining migration work"); final plan agents/004-planner-resume-result.md §2, §5.5,
§7 docs list; decisions.md (D-01, D-02 incl. A-03 deferral and A-05 interpretation, D-03);
clarifications.md (C1, C2); implementation reports agents/005-implementer-i2-result.md and
agents/006-implementer-i1-result.md (actual messages and deviations — document actual behavior,
not planned behavior). Inspect the actual code in tools/workflow/{plugin-runtime,project-context,
start-task,task-record,fingerprint,audit-report}.mjs and scripts/plugin-package.mjs where needed.

Target files (from plan §7, with line hints): plugin/docs/WORKFLOW.md, plugin/docs/FOLLOW_UP.md,
plugin/docs/AUDIT.md (paths relative to tasks.root, scratch from prepare, config-resolution record
type, record --input rejection), plugin/skills/{task,bug,follow-up}/SKILL.md (argument-hint, scratch
from prepare, configuration summary, Q2 dispatch rule), plugin/README.md, docs/CONFIG_LOADER.md,
docs/WORKFLOW_CONFIG_CONTRACT.md (status, §1, §13 progress note, §15 decisions),
docs/workflow-config/VALIDATION_CASES.md §18 (coverage and deviations: L-03…L-06, A-01/A-05/A-06,
AT-06 part, A-03 deferred), docs/WORKFLOW_AUDIT_RECORDS.md, docs/WORKFLOW_PLATFORM_ROADMAP.md,
docs/USER_WORKFLOWS.md, README.md, AGENTS.md and CLAUDE.md (consistent with each other).

Rules: say only what is delivered and tested; name what remains unmigrated (plan §5.5 unmigrated
list, A-03, user-instruction overrides, CI readiness, shell rendering, machine-local file,
DAYFLOW rename, Dayflow activation). Hosted CI results belong to the PR, not the docs. Keep
existing style and brevity. Do not edit the schema file or historical task audits. Note that
plugin/** files are part of the plugin artifact digest (expected to change in this task).
