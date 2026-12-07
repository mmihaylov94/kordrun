# Planner brief: step 6, Package the Claude workflows (draft plan)

Task: docs/tasks/2026-12-07-step6-claude-plugin-packaging (feature, unconfigured repository, branch
feat/2026-12-07-step6-claude-plugin-packaging from main d7cb89e). Full user request: prompts/001.md in the task
directory; read it first. You are READ ONLY. Draft one bounded plan and save nothing; return it as your report.

## What the coordinator has already established (do not re-derive)

- Builder/installer: scripts/plugin-package.mjs. `build` writes dist/claude-plugin/<digest>/ from an explicit allowlist
  (plugin/ content matched by a regex, 18 runtime modules, loader defaults + schema, a minimal package.json), LF-normalized
  text, sha256 digest over sorted name+text, version = plugin.json version + "." + digest[0:12], plus
  kordrun-install.json {owner, schema_version, source_hash, version, files}. `install` always rebuilds from the source
  checkout and then installs to <config-home>/skills/kordrun (config home = --config-home, else CLAUDE_CONFIG_DIR, else
  ~/.claude; must be absolute). An identical install is a no-op; an existing different/edited/unmanaged folder throws.
  There is no way to install a previously built artifact by path, and a foreign folder without kordrun-install.json
  fails with a raw ENOENT (absolute path in the message). Check these and anything else you find.
- Plugin source: plugin/.claude-plugin/plugin.json (version 0.2.0-dev.0), README.md, agents/ (7), skills/ (task, bug,
  follow-up, test, commit, ci), hooks/hooks.json (SessionStart, SessionEnd, SubagentStart, SubagentStop,
  PostToolUse/PostToolUseFailure on Agent|Task, exec form via ${CLAUDE_PLUGIN_ROOT}), docs/ (WORKFLOW, AUDIT, FOLLOW_UP,
  OUTCOMES).
- Tests: tests/plugin.test.mjs (13 tests: determinism and exclusions, CRLF identity, foreign-folder refusal, installed
  launcher in a different repo, follow-up, outcome, hooks) and tests/package.test.mjs (npm pack archive offline install).
  CI: .github/workflows/workflow-tools.yml runs `npm run check` on ubuntu-24.04 and windows-2025 (required checks
  "Workflow tooling checks (Linux)" / "(Windows)").
- docs/USER_WORKFLOWS.md "Install locally" names Claude Code 2.1.334; installed clients today: Claude Code CLI 2.1.337
  and VS Code extension anthropic.claude-code 2.1.337 (win32-x64). WSL2 Ubuntu is available with Node 22 through mise
  (step 5 ran checks there). The personal install at ~/.claude/skills/kordrun is 0.2.0-dev.0.2c26b796b737 and must not
  be changed.
- Live-run constraints found: an isolated CLAUDE_CONFIG_DIR is NOT logged in (`claude auth status` loggedIn false);
  the VS Code setting claudeCode.environmentVariables is machine-scoped (user settings), and the owner forbids changing
  their settings. Step 5's terminal technique (evidence 013/014 of the step 5 task): default-home auth, a session
  `--settings` file disabling `kordrun@skills-dir`, `--plugin-dir` at the candidate, telemetry off, audit homes
  redirected, push/gh refused; it showed exactly one `kordrun@inline` plugin. Agent delegation was refused there, so no
  real worker identity or SubagentStart/Stop capture was observed; step 6 must observe one.
- A plausible isolated VS Code route that changes no personal settings: a separate VS Code instance
  (`code --user-data-dir <T>/vscode --new-window <checkout>`, launched with CLAUDE_CONFIG_DIR=<T>/claude-home in its
  environment) using the user-scope install made by our installer in <T>/claude-home, where the owner signs in once.
  The coordinator will verify feasibility during live acceptance; plan for it but include a fallback and the exact
  single manual action/result format the request requires.

## What to produce

Goal, exclusions (step 7+ CLI/collector packaging, service upgrades, permissions, no npm publish, no change to the
personal install/collector/Dayflow/settings), acceptance criteria (numbered AC-xx, each tagged fixture / CLI-live /
VS Code-live / hosted-CI), a code map, gaps to fix with the smallest safe design (for example installing a prebuilt
artifact by path, clearer refusal messages, recovery for an interrupted install's leftover staging folder, any
allowlist or exclusion holes, version/identity output), ownership split (one implementer, one test-writer, disjoint
files; docs later by docs-updater), the live acceptance scenario (disposable checkouts with a local bare origin, one
configured and one unconfigured project, terminal vs VS Code split, task/bug entry, startup+bind, one tiny real agent
dispatch, interruption and fresh-session recovery, same-session /kordrun:follow-up, hook capture), the Windows/Linux
identity check, verification commands, and the step 6 roadmap checklist rows. List only material questions for the
owner (at most 4, with a recommended option each). Keep the plan compact.
