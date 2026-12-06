Planner brief: DRAFT (task 2026-12-06-configuration-aware-agent-profiles, feature workflow)

Task directory: docs/tasks/2026-12-06-configuration-aware-agent-profiles/ (branch
feat/2026-12-06-configuration-aware-agent-profiles from origin/main ef38c62). The exact user request
is prompts/001.md in that directory: read it in full; it is authoritative.

Goal: the next slice of roadmap step 5, configuration-aware agent profiles: per-role `model`,
`effort` and `max_turns` for workflow agents, applied at dispatch for task, bug and follow-up
workflows where Claude Code can enforce them, with a factual configured/requested/observed audit.

Read (only what is relevant): AGENTS.md, docs/WORKFLOW_CONFIG_CONTRACT.md sections 3, 4, 10, 13, 15;
docs/CONFIG_LOADER.md; plugin/docs/WORKFLOW.md (Configuration summary, Audit and scheduling);
plugin/docs/AUDIT.md (Dispatch); plugin/docs/FOLLOW_UP.md; plugin/skills/{task,bug,follow-up}/SKILL.md;
plugin/agents/*.md frontmatter; tools/workflow/project-context.mjs (installedProfiles, summary
profiles); tools/workflow/plugin-runtime.mjs (resume/start summary, recordedProfile, captureHook);
tools/workflow/task-record.mjs (dispatch validation, ledger/status rendering); tools/workflow/
agent-audit.mjs (normalizeHook configured/requested/observed); tools/workflow/audit-report.mjs;
the config-resolution evidence shape (configured_profiles) in config-loader.mjs; existing tests
(tests/, tools/workflow/*.test.mjs) and the relocated-artifact/package tests.

Runtime facts already established from this Claude Code session's tool schemas (treat as given;
an independent docs research brief is running in parallel and the coordinator will pass its
findings to you at finalization, so mark dependent decisions as provisional):
- Agent tool: `model` parameter enum [sonnet, opus, haiku, fable] only (aliases, no full IDs);
  `effort` parameter enum [low, medium, high, xhigh, max]; NO max-turns parameter.
- SendMessage (the resume path for an existing agent): no model, effort or turn parameters at all.
- Installed plugin agent definitions fix model, effort and maxTurns in frontmatter; the plugin is
  installed user-level and is not regenerated per project.
- The hook already records requested_model/requested_effort from Agent tool_input and
  observed_model from tool_response.resolvedModel, observed_effort from SubagentStop effort.level.
Consequences to plan around (verify against code): a configured full model ID cannot be sent through
the Agent parameter; a configured effort or alias model can be sent on fresh dispatches only; a
configured max_turns that differs from the installed maxTurns cannot be enforced by any parameter;
a resume cannot change any setting, so a changed profile on a resumed worker either keeps the old
settings or needs a replacement worker.

Deliver a draft plan (return it as your result; do not write files) with:
1. Goal, explicit exclusions (user-instruction override persistence, validator/legacy launcher
   migration, Dayflow activation, PostgreSQL, collector/global installation changes).
2. Design: (a) a runtime command (e.g. `profile`/`dispatch-profile`) or extension that, for a task
   and role, returns the effective profile, which fields are sendable via the Agent parameters, the
   exact parameters to send, unsupported-field diagnostics, and the verified config-resolution
   revision used; (b) resume decision logic when the profile changed since the worker's last
   dispatch (reuse vs replacement with reason); (c) recorder schema changes: dispatch profile gains
   requested max_turns? configured_* snapshot and config revision link per dispatch, kept additive
   and backward compatible with historical records (old `profile: {model, effort}`); (d) hook/report
   changes for observed_* (keep unknown as unknown, show differences only with evidence, keep
   SubagentStop effort distinct from request-level effort, turn count/stop reason distinct from
   cap enforcement); (e) execution.md/status/report rendering per dispatch including resumes and
   replacements, preserving provisional/partial capture warnings; (f) skill/protocol text changes
   for task, bug, follow-up dispatch; (g) unconfigured projects unchanged.
3. Material questions for the user, especially where Claude cannot enforce part of the contract
   (max_turns, full model IDs, resume changes): give options with your recommendation.
4. Numbered acceptance criteria, code map, file ownership split for at most two implementers plus a
   test writer with disjoint files, and the verification plan (scoped tests, `npm run check`,
   relocated plugin artifact test, Linux/Windows CI) distinguishing fixture coverage from live
   Claude verification.
Keep it bounded; cite file:line evidence.
