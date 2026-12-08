# D002 brief: planner draft for roadmap step 8 (permission profiles and settings management)

Task: docs/tasks/2026-12-08-step8-permission-profiles (feature workflow, unconfigured repository, branch
feat/2026-12-08-step8-permission-profiles from origin/main 1ff07ab). Read-only: draft the plan, do not implement.

## Inputs (read these, do not reload unrelated specs)

- Request: prompts/001.md (verbatim user prompt; all four numbered parts are acceptance scope).
- Current Claude Code docs facts: agents/001-docs-research-result.md (rule order deny > ask > allow; lists merge across
  scopes; `PowerShell(...)` rules exist; `Bash(x *)` wildcard semantics; compound commands need every part allowed;
  protected paths; managed settings paths, `managed-settings.d/`, Windows HKLM/HKCU policy keys;
  `allowManagedPermissionRulesOnly`; `$CLAUDE_CONFIG_DIR/settings.json`; `-p` denies anything needing approval;
  `--permission-prompts none|host`, PermissionRequest hooks, `permission_denials` in stream-json).
- Roadmap step 8 and follow-up F-03 (assigned to step 8): docs/WORKFLOW_PLATFORM_ROADMAP.md.
- Contract: docs/WORKFLOW_CONFIG_CONTRACT.md section 7 ("No permissions ... Any step 8 derivation of permission rules
  from `commands` is a separate reviewed change") and the commands schema; docs/CONFIG_LOADER.md as needed.
- Packaged CLI: tools/cli/main.mjs (flags, ACCEPTS, USAGE, exit codes), tools/cli/lifecycle.mjs (state, guard,
  `settingsOf`, `telemetry`, `init`), tools/cli/state.mjs, tools/workflow/claude-settings.mjs (existing telemetry
  settings edit: owned-key record, compare-before-rename, no byte backup, managed status 'unknown' because no managed
  path is ever passed), tools/workflow/command-render.mjs (the exact lines agents run for configured checks:
  PowerShell `Set-Location ...; & 'npm' 'run' 'check'; $kordrunOk = $? ...` and POSIX `cd '...' && 'npm' ...`),
  scripts/release-pack.mjs and package.json `files` (explicit inclusion list), tests/kordrun-cli.test.mjs and
  tests/kordrun-fixtures.mjs for test conventions, docs/USER_WORKFLOWS.md "Packaged command line".
- Earlier live-run conventions: docs/tasks/2026-12-07-step6-claude-plugin-packaging/evidence/008-terminal-live.md and
  docs/tasks/2026-12-07-step7-cli-collector-packaging/evidence/014-*.md, 015-*.md (isolation, disposable clones,
  evidence style). AGENTS.md rules: no publication, `private: true`, no lifecycle scripts, package tests isolated with no
  real services, Claude sessions or registry access.

## Coordinator observations (facts, not decisions)

- Windows host: Claude Code 2.1.337. WSL2 Ubuntu has no `claude` installed; its node comes from mise (22.x available).
- `claude --help` 2.1.337 lists `--setting-sources user,project,local`, `--settings <file-or-json>`,
  `--permission-prompts host|none`, `--allowedTools`, `--disallowedTools`, `--strict-mcp-config`, `--permission-mode`.
- Live classification idea for part 3: in `-p` mode with a PermissionRequest hook (via `--settings`) that only logs,
  an allowed call executes, an "ask" call fires the hook and is then denied, and a "deny" call is denied without the
  hook. Harmless stand-ins: a local bare repo as the push remote, a fake `npm publish` target never reached, a
  scratch file for `rm`. Whether rendered configured-check lines (quoted argv, `Set-Location`/`cd` prefix, PowerShell
  exit suffix) match argv-shaped rules is unknown and must be found live, not assumed.
- Authentication for isolated Claude configurations on Windows and Linux is an open owner question (sign-in in a
  temporary CLAUDE_CONFIG_DIR, a token, or default home with restricted `--setting-sources`). Plan the live
  verification so either answer works, and list the question.

## Draft (write plan text in your result; the coordinator saves it as plan/001-draft.md)

1. Goal, explicit exclusions (steps 9 and 10, npm publication, changing installed agent definitions, activating
   templates, automatic setup in `init`).
2. Design with decisions and rejected alternatives:
   - Profile content: concrete allow/ask/deny lists for routine repo work (read/edit in project, git read and local
     write operations, configured checks, Kordrun runtime calls) and the publishing/destructive boundary (push, PR
     creation/merge, release, npm publish, force push, reset --hard, clean, branch -D, rm -rf ...), each rule justified
     against the docs semantics; no `Bash(*)`, no `Bash(node *)`-style interpreter wildcard, no defaultMode/bypass.
     Bash and PowerShell forms. Which parts are static (shipped, reviewed file in the package) and which are generated
     (absolute paths such as the installed plugin runtime, configured-check argv from kordrun.config.json) and where
     each lands (user settings vs project `.claude/settings.local.json`; never a committed shared file unless argued).
   - CLI surface: e.g. `kordrun permissions preview|apply|status|remove` with flags (scope, settings path, project),
     exact preview output (diff of the JSON), stale-preview protection (preview hash passed to apply), JSON output,
     exit codes consistent with main.mjs, redaction rules.
   - Ownership record: where stored (outside repos, in the Kordrun home), schema, how removal keeps pre-existing rules
     and user-changed entries, idempotent apply/remove, crash safety (reuse claude-settings.mjs patterns or a shared
     module), malformed settings, changed-after-preview, symlinks, BOM/CRLF, comments not supported by JSON.
   - Managed policy: which managed sources are read (files, drop-in dir, Windows registry read-only), what refuses vs
     warns (e.g. allowManagedPermissionRulesOnly, managed deny overlapping), and CLAUDE_CONFIG_DIR resolution (F-03).
   - Interaction with existing telemetry setup (shared settings writer? same file) and `init` (stays explicit).
   - Configured checks: whether/how rules are derived from kordrun.config.json `commands` (contract section 7 says a
     separate reviewed change; this step is that change), and how they must match the rendered lines.
3. Acceptance criteria (numbered, testable), separating fixture tests from live Claude checks on Windows and Linux.
4. Code map and file ownership for at most two implementers plus one test writer with disjoint files; settled
   interfaces between them.
5. Verification: tests to add (names), `npm run check`, release tarball, live script outline (disposable repos,
   isolation, what is recorded, Claude versions), docs to update (USER_WORKFLOWS, roadmap step 8 checklist, README,
   AGENTS.md/CLAUDE.md, CONFIG contract note), and audit evidence layout.
6. Material owner questions (at most 4, each with options and your recommendation).

Keep it bounded and concrete. Cite file:line for claims about existing code.
