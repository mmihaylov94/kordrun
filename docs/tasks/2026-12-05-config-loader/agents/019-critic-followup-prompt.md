# D019 — plan critic (W-critic, replacement runtime) — critique of plan revision 4

Task: docs/tasks/2026-12-05-config-loader, branch feat/2026-12-05-config-loader (PR #3). The session-1 critic
runtime cannot be resumed from this conversation; you are a replacement instance of the same logical worker.

Review once, independently, the follow-up plan revision 4:
docs/tasks/2026-12-05-config-loader/agents/018-planner-followup-result.md
against the exact request docs/tasks/2026-12-05-config-loader/prompts/002.md and the actual code
(tools/workflow/config-loader.mjs, tools/workflow/start-task.mjs, tests/config-loader.test.mjs,
tests/config-fixtures.mjs, docs/CONFIG_LOADER.md, docs/workflow-config/project-config.v1.schema.json).
Revisions 1–3 and their critique are settled history; do not reopen them.

Focus on: correctness of the resolved-path algorithm for links and missing descendants on Windows (junctions,
case-insensitivity, `realpathSync.native`) and Linux; whether the ENOTDIR/`blocked` design can leak a raw
filesystem error or misclassify dangling links; whether validating `base_ref` in all branch modes could reject a
value start-task legitimately records; whether every finding has a regression that genuinely fails before the fix;
truthful platform skips; scope creep; and missing acceptance criteria.

Return prioritized findings (F-n: severity blocker/major/minor, evidence with file:line, concrete correction).
Read-only. Do not implement or repeat the whole investigation.
