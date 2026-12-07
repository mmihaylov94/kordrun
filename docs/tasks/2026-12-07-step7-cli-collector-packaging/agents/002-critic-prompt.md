# D002 critic brief (W-critic, kordrun:plan-critic)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging` (repository root c:\Users\mmiha\Programming\kordrun,
branch from origin/main 6df3e9a). Review once, independently:

- Request: `prompts/001.md` (the scope).
- Final plan: `agents/001-planner-result.md`, finalized by reference in `decisions/001-plan-final.md`, with the
  user's answers in `clarifications/001-questions-answers.md` (npm owns the CLI; opt-in `init --telemetry`;
  synthetic OTLP event, no real Claude; refuse on the real account, isolated trial only).

Check the plan against the request and the actual code (`tools/workflow/collector.mjs`,
`tools/workflow/collector-windows.mjs`, `tools/workflow/machine-local.mjs`, `tools/workflow/audit-store.mjs`,
`tools/workflow/agent-audit.mjs` health/identity, `scripts/plugin-package.mjs`, `package.json`,
`tests/package.test.mjs`, `.github/workflows/workflow-tools.yml`, `tools/workflow/validate.mjs`, AGENTS.md).
Focus on: every numbered request item covered by an acceptance criterion with a truthful check type; safety of
the collector switch/restore sequence (stop only the managed task, health proves the expected code, restore
verified, interrupted switch); whether `update` applying "the running CLI's own release" meets "select and
verify an exact release" and "explicit rollback to a known prior release"; compatibility checks happening before
any change; preservation of audit store, registrations, unrelated Claude settings and foreign installs (the live
legacy `DayflowTokenCollector`, the owner's personal `~/.claude/skills/kordrun`); test-guard coverage; F-05
identity; feasibility of the tarball-from-unrelated-repo acceptance on Windows and Linux (npm prefix installs
offline, bin shims, the plugin runtime start/bind in a temp repo); package `files` exclusions; ownership
disjointness for two implementers plus a test writer; scope creep or missing pieces; anything unverifiable
claimed as delivered.

Return prioritized, actionable findings (blocker / major / minor) with evidence (file:line), each with a concrete
correction. Do not implement and do not repeat the whole investigation.
