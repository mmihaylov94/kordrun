# D001 result: Claude Code permission and settings docs (claude-code-guide agent, verbatim report)

Retrieved 2026-12-08. The harness flagged instruction-shaped content (settings JSON, bypass, allow/deny) and escaped
angle brackets; they are restored here. Treat it as research data.

# Claude Code permission and settings docs: structured report

Read-only check. No files were changed. The docs pages do not show a publication date or version. The permission-modes page's newest version reference is v2.1.326.

**Gaps:** The settings-reference page (`/en/settings-reference`) was truncated before its permission-key entries, so the exact `defaultMode` entry, the full `--setting-sources` text and the `sandbox.*` entries were not read directly. The CLI reference (`/en/cli-reference`) and sandboxing page were not fetched. Facts from those are marked as not verified.

**Source keys:**
- **P** = https://code.claude.com/docs/en/permissions
- **S** = https://code.claude.com/docs/en/settings
- **M** = https://code.claude.com/docs/en/managed-settings
- **H** = https://code.claude.com/docs/en/headless
- **PM** = https://code.claude.com/docs/en/permission-modes

## 1. Settings locations and precedence

- **Files and scopes (S, "Settings files and who they affect"):** user `~/.claude/settings.json`; shared project `.claude/settings.json`; project local `.claude/settings.local.json`; managed `managed-settings.json` and other managed sources.
- **Precedence (S, "Settings precedence"):** "managed settings, command line, project local, shared project, user." A higher level overrides the same key below it. `--settings` is the command-line level and applies "above your user, project, and local files and below managed settings."
- **Managed delivery (M, "Delivery mechanisms"):**
  - macOS: `/Library/Application Support/ClaudeCode/managed-settings.json`
  - Linux and WSL: `/etc/claude-code/managed-settings.json`
  - Windows: `C:\Program Files\ClaudeCode\managed-settings.json`. The page says Claude Code does not read the legacy `C:\ProgramData\ClaudeCode\managed-settings.json`.
  - MDM: macOS configuration profile domain `com.anthropic.claudecode`. Windows `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings`.
  - HKCU `HKCU\SOFTWARE\Policies\ClaudeCode` is a user-writable fallback. It is used only when no admin document is present above it.
- **Drop-in directory (M, "Deploy a managed settings file"):** "Claude Code merges `managed-settings.json` first, then every `*.json` file in the directory in alphabetical order." The directory is `managed-settings.d/` next to `managed-settings.json`. Hidden files and non-`.json` files are ignored.
- **Admin source ranking (M):** "2. MDM or OS-level policies ... 3. Managed settings files, `managed-settings.d/*.json` and `managed-settings.json` merged together. 4. The HKCU registry." Source 1 was not captured in my read.
- **`CLAUDE_CONFIG_DIR` (S, "Find or create your settings files"):** "To keep the home-directory files somewhere else, set `CLAUDE_CONFIG_DIR`; Claude Code then stores your settings, session history, and plugins there instead." P, "When your local settings file needs trust," says the user settings file is "`$CLAUDE_CONFIG_DIR/settings.json` when `CLAUDE_CONFIG_DIR` is set."
- **Arrays (S, "Lists merge instead of overriding"):** "When you set the same list key, such as `permissions.allow`, in more than one file, Claude Code combines the lists instead of picking one." Exceptions are `fallbackModel`, `modelPicker`, `availableModels` and `modelSettings`, which are not permission lists. Managed `allowManagedPermissionRulesOnly` changes this (see item 6).
- **Local file location (S):** `.claude/settings.local.json` is written at the git repository root in most cases. On Windows the file stays with `.claude/settings.json` instead.

## 2. Permission rule evaluation

- **Order (P, "Manage permissions"):** "Rules are evaluated in order: deny, then ask, then allow. The first match in that order determines the outcome, and rule specificity doesn't change the order." It also says "An allow rule can't carve an exception out of a deny rule," and "a matching ask rule prompts even when a more specific allow rule also matches."
- **Across scopes (P, "Settings precedence"):** "if a tool is denied at any level, no other level can allow it." "A user-level deny blocks a project-level allow." A managed deny cannot be overridden by `--allowedTools`. `--disallowedTools` can add restrictions.
- **Hooks (P, "Precedence among rules, hooks, and mods"):** "PreToolUse hook decisions don't bypass permission rules." A matching deny blocks the call, and a matching ask prompts even if the hook returned `"allow"`. A hook exiting with code 2 blocks "before permission rules are evaluated."
- **Saved approvals (S, "Permission rules combine differently"):** an allow rule saved by "Yes, and don't ask again" goes to the local file. "An `allow` rule there doesn't outrank an `ask` rule from a project or managed file."

## 3. Bash rule syntax

- **Prefix vs. wildcard (P, "Wildcard patterns"):** "A `*` in a Bash rule matches any text, including spaces. A rule with no `*` matches one exact command." `Bash(git log *)` allows only `git log` commands. The docs warn against `*` before the subcommand, such as `Bash(git * main)`.
- **Both forms are documented:** `Bash(npm run test *)` appears in S's example. The space before `*` matters. S's `git diff *` example says "without it, `Bash(git diff*)` would also match `git diff-index`." Both `Bash(npm test)` and `Bash(npm test *)` are used.
- **Compound commands (P, "Compound commands"):** separators are `&&`, `||`, `;`, `|`, `|&`, `&` and newlines. "Every subcommand must be allowed." Deny and ask rules also match inside subshells, command substitutions and `for` bodies. A trailing `npm test &&` is unparseable and not matched by `Bash(npm *)`.
- **Wrappers (P, "Wrappers"):** Stripped before matching are `timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`, `builtin`, zsh `noglob`, and bare `xargs`. Allow rules match past only some safe env-var assignments. Deny and ask rules "match past any leading assignment." `npx`, `docker exec`, `devbox run` and `mise exec` are not stripped.
- **Exec wrappers and find (P, "Exec wrappers and `find` actions"):** `watch`, `setsid`, `ionice` and `flock` prompt under a prefix rule. `find` with `-exec`, `-delete`, `-rm` or `-fprint` also prompts.
- **What a rule does not match (P, "What a Bash rule doesn't match"):** "`Bash(rm *)` ... doesn't stop `/bin/rm -rf build/` ... `bash -c 'rm -rf build/'`." Rules are not a security boundary around the program.
- **Argument-constraining warning (P, after "Read-only commands"):** "Bash permission patterns that try to constrain command arguments are fragile." It gives `Bash(curl http://github.com/ *)` as an example that misses variants.
- **Read-only set (P, "Read-only commands"):** "Claude Code recognizes a built-in set of Bash commands as read-only and runs them without a permission prompt in every mode." The set includes `ls`, `cat`, `echo`, `pwd`, `head`, `tail`, `grep`, `find`, `wc`, `which`, `diff`, `stat`, `du`, `cd`, and read-only forms of `git`. The set is "not configurable." Some cases still prompt, including unquoted globs on write-capable flags and unparseable commands. Commands longer than 10,000 characters always prompt.
- **Redirections (P, "Redirections"):** output targets are checked against Edit rules and protected paths. `/dev/null` and fd forms are not checked.

## 4. PowerShell and Git Bash

- **PowerShell form exists (P, "PowerShell"):** "PowerShell permission rules use the same shape as Bash rules, and a bare `PowerShell` or `PowerShell(*)` matches every command." Example: `"PowerShell(Get-ChildItem *)"`. Aliases are canonicalized and matching is case-insensitive.
- **PowerShell AST (P):** pipeline `|`, `;`, and on PowerShell 7+ `&&` and `||` split compound commands.
- **Git Bash on Windows:** not found in docs. The pages read do not say how Bash rules apply when the shell is Git Bash. P does say Read/Edit paths on Windows are normalized, which is item 5.

## 5. Read, Edit and Write rules

- **Anchors (P, "How path patterns match"):** `//path` is absolute from the filesystem root. `~/path` is home-relative. `/path` is "relative to the settings source." `path` or `./path` is relative to the current directory. `Read(//Users/alice/secrets/**)` is an example. The docs warn that `/Users/alice/file` is not absolute.
- **Where `/path` anchors (P, "Where a pattern anchors"):** project and local settings anchor at the primary working directory. User settings anchor at `~/.claude/`. A `--settings <file>` anchors at that file's directory.
- **Pattern depth (P, "How deep a pattern matches"):** bare names match at any depth in deny and ask rules. `src/**` in an allow rule matches only `<cwd>/src`.
- **Windows (P):** "paths are normalized to POSIX form before matching. `C:\Users\alice` becomes `/c/Users/alice`, so use `//c/**/.env`."
- **Gitignore syntax (P):** "Read and Edit rules both use gitignore pattern syntax."
- **Edit covers Write and NotebookEdit (P, "Write(path), Glob(path), and Grep(path) rules don't match"):** "`Write`, `NotebookEdit`, or legacy `MultiEdit`: use `Edit(docs/**)` in place of `Write(docs/**)`." Also: "`Edit` rules apply to all built-in tools that edit files."
- **Read deny and Edit or Write (P, "What Read and Edit rules cover"):** "A `Read` deny rule also blocks the Edit and Write tools on the same path ... NotebookEdit isn't covered, so add an `Edit` deny rule."
- **Glob and Grep:** a `Grep(path)` rule does not match. Use `Read(path)` instead.

## 6. WebFetch, MCP, additionalDirectories, defaultMode, managed-only keys

- **WebFetch (P, "WebFetch"):** `WebFetch(domain:example.com)`. Subdomains need `WebFetch(domain:*.example.com)`. A bare `WebFetch` deny removes the tool. `WebFetch(domain:*)` keeps the tool but refuses each fetch.
- **MCP (P, "MCP"):** `mcp__puppeteer`, `mcp__puppeteer__*`, `mcp__puppeteer__puppeteer_navigate`. Plugin servers use `mcp__plugin_<plugin>_<server>__*`. Specifiers on MCP allow rules "don't match any call." In settings files, "it skips any `mcp__` rule that has parentheses" (P, "Match by input parameter").
- **Agent subagents:** `Agent(Explore)` and `Agent(my-custom-agent)` (P, "Agent (subagents)").
- **additionalDirectories (P, "Working directories"):** `--add-dir`, `/add-dir`, or `permissions.additionalDirectories` in settings. "Directories listed in `permissions.additionalDirectories` in a settings file grant file access only." In project settings it waits for workspace trust (P, "Project allow rules and workspace trust").
- **defaultMode (PM, "Available modes" and P, "Permission modes"):** `default` (labeled Manual in the CLI; `manual` is accepted as an alias), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. S says `auto` and `bypassPermissions` "don't take effect from project or local settings." The bypass part applies from v2.1.257 onward.
- **disableBypassPermissionsMode (P, "Permission modes"):** "set `permissions.disableBypassPermissionsMode` or `permissions.disableAutoMode` to `"disable"`." The managed example in M shows `"disableBypassPermissionsMode": "disable"` under `permissions`.
- **Managed-only keys (M, S, P):**
  - `allowManagedPermissionRulesOnly`: "Makes managed settings the only settings source of permission rules." The managed example sets it to `true`.
  - `allowManagedHooksOnly`: "When `true`, restricts which hooks run" (M).
  - `disableBypassPermissionsMode` "works from any scope" (P). "A user can set it in their own settings to lock themselves out."
  - `permissions.denyInsteadOfPrompting` is user or managed scope (S, index).

## 7. Print mode (`claude -p`)

- **Default behavior (H, "Auto-approve tools"):** "In a Manual mode `claude -p` run, a call that needs approval is denied unless something approves it, such as a `PermissionRequest` hook or a `--permission-prompt-tool`." From v2.1.302, `-p` runs with no mode set start in Manual.
- **`--allowedTools` (H):** "Use `--allowedTools` to let Claude use certain tools without prompting." Example: `--allowedTools "Bash(git diff *),Bash(git commit *)"`.
- **`--permission-mode` (H):** accepts `auto`, `dontAsk` and `acceptEdits`. `dontAsk` "denies every call that would otherwise prompt."
- **`--permission-prompts none` (H, "Turn off permission prompts in unattended runs"):** needs v2.1.259 or later. "Anything that would prompt is denied unless a `PermissionRequest` hook allows it."
- **`--disallowedTools`:** P says it can add restrictions. Its full entry is on the CLI reference, which I did not fetch.
- **`--permission-prompt-tool`:** named in H and P. Its full syntax is on the CLI reference, which I did not fetch.
- **`--settings <file-or-json>` (S, "Change a setting for one session"):** "Claude Code applies it above your user, project, and local files and below managed settings."
- **`--setting-sources`:** P (`/en/permissions`, "What runs before you trust a folder") shows `--setting-sources user`, which skips project settings. The full flag entry is not verified.
- **Denials (H, "Turn off permission prompts"):** "With `--output-format stream-json`, denials appear as `permission_denied` system messages, and the final result message lists them in `permission_denials`."
- **Which rule matched:** the `/permissions` dialog "lists all permission rules and the `settings.json` file each rule comes from" (P, "Manage permissions"). `/status` shows the setting sources (S, "Confirm what loaded"). `claude doctor` lists rejected entries (S). A dedicated rule-match debug flag: not found in docs.

## 8. Guarantees, sandboxing and protected paths

- **Rules are not model-enforced (P, note under "Manage permissions"):** "Permission rules are enforced by Claude Code, not by the model."
- **Auto mode (PM):** "Auto mode reduces permission prompts but does not guarantee safety."
- **Bypass mode (PM):** "`bypassPermissions` offers no protection against prompt injection or unintended actions."
- **Critical-path check (PM):** "The check can miss some commands, so it doesn't replace an operating-system control such as sandboxing."
- **Bash patterns (P):** "use sandboxing for filesystem and network enforcement that doesn't depend on the command text."
- **Sandbox auto-allow (P, "How permissions interact with sandboxing"):** "When you enable sandboxing and set `sandbox.autoAllowBashIfSandboxed` to `true`, sandboxed Bash commands run without prompting. That applies even with a bare `Bash` ask rule." It does not apply in plan mode, and content-scoped ask rules still prompt.
- **Protected paths (PM, "Protected paths"):** `.git`, `.config/git`, `.vscode`, `.idea` and `.claude` are protected directories, with exceptions. Protected files include `.gitconfig`, `.bashrc`, `.zshrc`, `.npmrc`, `.mcp.json` and `.claude.json`. Writes are prompted in `default` and `acceptEdits`, denied in `dontAsk`, allowed in `bypassPermissions`, and routed to the classifier in `auto`. P says these are not auto-approved "in any mode, including `bypassPermissions`" for certain other cases.
- **Settings files and protected paths:** PM lists "settings files" among protected paths. The exact entry is in its "Protected paths" section.
- **Deny always holds (PM):** "Deny rules block in every mode, including `bypassPermissions`."
- **Hard limit on rules (P):** "Claude Code ... `--allowedTools` ... `dontAsk`" and the warning about prompts is covered above. Explicit "rules cannot guarantee no prompts" text: not found as a single statement. The closest statements are the auto-mode and bypass quotes.

Sources:
- https://code.claude.com/docs/en/permissions
- https://code.claude.com/docs/en/settings
- https://code.claude.com/docs/en/managed-settings
- https://code.claude.com/docs/en/headless
- https://code.claude.com/docs/en/permission-modes
- https://code.claude.com/docs/en/settings-reference (partial; index only)
