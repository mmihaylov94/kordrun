# D001 brief: Claude Code permission documentation check (read-only research)

Task: docs/tasks/2026-12-08-step8-permission-profiles (Kordrun roadmap step 8: package a reviewed Claude Code
permission profile and a CLI that previews, applies, reports and removes it in a user's or project's settings).

Check the CURRENT official Anthropic documentation (code.claude.com/docs, especially /permissions, /settings,
/iam if relevant, and the managed-settings / precedence material). Report facts with the exact URL for each,
quoting short exact snippets where syntax matters. Do not rely on memory where the page can be read; say
"not found in docs" when a fact is not documented.

Answer:

1. Settings file locations and precedence: managed (all mechanisms and per-OS paths, including
   managed-settings.json and any drop-in directory), command-line, local project (.claude/settings.local.json),
   shared project (.claude/settings.json), user (~/.claude/settings.json). How CLAUDE_CONFIG_DIR affects the user
   settings path. Whether arrays like permissions.allow are merged across scopes or replaced.
2. Permission rule evaluation: deny vs ask vs allow order; does a deny or ask at any scope beat an allow at a
   higher-precedence scope? Exact semantics.
3. Bash rule syntax: `Bash(npm run test:*)` vs `Bash(npm run test *)`, prefix vs wildcard matching, how compound
   commands (&&, ;, |), subshells, redirections, env-var prefixes and wrappers (timeout, xargs, etc.) are
   handled, and the documented warnings about argument-constraining Bash patterns. Is there a read-only command
   set that never prompts? Which built-in commands are auto-approved?
4. PowerShell tool rules on Windows (is there a `PowerShell(...)` rule form?), and how Bash rules apply when
   the shell is Git Bash on Windows.
5. Read/Edit/Write rule syntax and path anchors (`//abs`, `~/`, `/project-relative`, `./`), gitignore-style
   matching, and whether Edit rules cover Write/NotebookEdit.
6. WebFetch(domain:...) and MCP rule syntax; `additionalDirectories`; `defaultMode` values (default,
   acceptEdits, plan, bypassPermissions, others?) and `disableBypassPermissionsMode`; managed-only keys such as
   `allowManagedPermissionRulesOnly` / `allowManagedHooksOnly`.
7. How `claude -p` (print / non-interactive) mode handles a tool call that needs approval (denied? error? the
   `--permission-mode`, `--allowedTools`, `--disallowedTools`, `--permission-prompt-tool` flags), and whether
   `--settings <file>` and `--setting-sources` exist and what they do. Is there a documented way to see which
   rule matched (e.g. /permissions UI, debug output, stream-json permission_denials)?
8. Any documented statement that rules cannot guarantee no approval prompts, sandboxing interaction
   (sandbox.autoAllowBashIfSandboxed), and protected paths that always prompt (e.g. .git, .claude, settings).

Return a compact structured report (headings 1-8), each fact with its URL. Note the docs date/version if shown.
No code changes.
