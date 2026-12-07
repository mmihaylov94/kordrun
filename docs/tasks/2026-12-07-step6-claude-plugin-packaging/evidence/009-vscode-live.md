# VS Code live run (L10-L12, AC-21)

Kind: VS Code live evidence. The owner performed the run in an isolated VS Code window; the coordinator verified the
files afterwards. Not terminal or fixture evidence.

## Setup

- VS Code 1.149.0 (`fd90a6deb021003d28f232fd2199a70348aa3d28`, x64), started by the coordinator as
  `Code.exe --user-data-dir <K>/vscode --new-window <K>/projects/conf-a` with inherited `CLAUDE*`, `VSCODE*`,
  `ELECTRON*`, `OTEL*`, `ANTHROPIC*`, `KORDRUN*` and `DAYFLOW*` variables removed.
- Extension `anthropic.claude-code` 2.1.337 (win32-x64), from the shared extensions folder. Its bundled CLI
  (`resources/native-binary/claude.exe --version`) reports `2.1.337 (Claude Code)`; the terminal CLI is also 2.1.337.
- The isolated profile's `claudeCode.environmentVariables` set `CLAUDE_CONFIG_DIR=<K>/claude-home`, both audit-home and
  both collector-home variables under `<K>`, and telemetry off; extension auto-update and update checks off.
- `<K>/claude-home/skills` held only `kordrun` (the installed candidate, `0.2.0-dev.0.d2f83c14b7b2`). The owner signed in
  to that temporary home.
- The first window was closed before any session ran (no `projects` folder in the temporary home, conf-a clean on
  `trunk`); the coordinator reopened it with the same command.

## Owner report

"VS Code done", with nothing unexpected reported. `/plugin` was not reported, so the one-plugin conclusion below is
inferred from the in-session `claude plugin list --json` and the transcript, not from the `/plugin` view.

## Coordinator check

- New files under the temporary home only: `.claude.json`, `.credentials.json`, `projects/<encoded conf-a path>/`
  with transcript `ad6cd071-7c29-4f6c-9061-ead039daf2e9.jsonl`, `session-env`, `plugins/data/kordrun-skills-dir`.
  The owner's `~/.claude/projects` gained no conf-a entry.
- Transcript: `entrypoint: claude-vscode`, `version: 2.1.337`, session `ad6cd071-7c29-4f6c-9061-ead039daf2e9`.
  The first user message is the whole of `vscode-prompt.md` as one message (pasted; the client wrapped it as pasted
  content). Claude read the guard script, ran it, and it printed `OK`. It then loaded `kordrun:task` through the Skill
  tool with the full multiline request (the single-message entry path) and quoted the project sentinel
  `ACCEPT-CONF-SENTINEL-73`.
- Entry point exercised in VS Code: fresh-session `/kordrun:task` (feature) on the configured project.
- Checkout `conf-a`: branch `feature/2026-12-07-farewell`, task `work/tasks/2026-12-07-farewell` (configured tasks root),
  base `origin/trunk`, nothing committed. `task.json` `runtime_artifact` = version `0.2.0-dev.0.d2f83c14b7b2`, source_hash
  `d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86`.
- Records: 1 config-resolution; 2 task-override `/task/delivery_mode` = `local-commit` (quote "Local commit only: do
  not push or open a pull request."); 3 config-resolution; 4 dispatch D001 `new` W-planner with `profile_evidence`
  (configured, installed and requested model `opus`, effort `high`, max_turns 30); 5 result D001 `completed`, runtime
  `aa988f1105ea13e1f`; 6 checkpoint `plan`. The Agent call carried `model: opus` and `effort: high`.
- Binding: session `ad6cd071…` bound to `work/tasks/2026-12-07-farewell` on `feature/2026-12-07-farewell`.
- Hooks (project store `.kordrun/agent-audit`): exactly one `SubagentStart` for `aa988f1105ea13e1f`
  (`kordrun:planner`), plus `PostToolUse`, `SubagentStop` and `SessionEnd`.
- In-session `claude plugin list --json` (saved by the workflow in `.work-scratch/plugin-list.json`): exactly one
  Kordrun entry, `kordrun@skills-dir`, version `0.2.0-dev.0.d2f83c14b7b2`, scope `user`, install path
  `<K>/claude-home/skills/kordrun`.
- Record hashes (sha256, first 16 hex): 000001 8cb9923ac03e2e71, 000002 b6c70ddd3378db6d, 000003 04d68fab2f38f2b8,
  000004 78eae7c0dbd6d094, 000005 e506516bace7b8bd, 000006 52e601a454128424; task.json 38c37baed98cb146.
