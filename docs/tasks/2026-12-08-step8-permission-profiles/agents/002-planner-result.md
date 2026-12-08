# D002 result: planner draft (kordrun:planner, verbatim report)

Received 2026-12-08. The harness escaped angle brackets as instruction-shaped content (settings JSON, bypass); they are
restored here.

I've drafted the plan below for the coordinator to save as `plan/001-draft.md`. I didn't edit any files. Four owner questions follow it. One part can't be settled by reading the code: whether Claude's permission rules match the exact command lines Kordrun renders for configured checks. The plan makes that a short live trial before implementation, with fallbacks.

---

# Step 8 draft plan: permission profiles and settings management

Task: `docs/tasks/2026-12-08-step8-permission-profiles` (feature workflow, unconfigured repository, branch `feat/2026-12-08-step8-permission-profiles` from `origin/main` 1ff07ab).
Inputs: `prompts/001.md`, `agents/001-docs-research-result.md` (D001), roadmap step 8 and F-03, contract section 7, the CLI code cited below.

## 1. Goal and exclusions

**Goal.** Ship one reviewed Claude permission profile. It covers routine repository work, Kordrun runtime calls and the configured checks from `kordrun.config.json`. Publishing and destructive actions stay outside automatic approval. The packaged CLI gets `kordrun permissions preview|apply|status|remove`, with an ownership record that makes removal safe. Real Claude Code behaviour is checked on Windows and Linux from isolated configurations.

**Exclusions:**
- Linux service (step 9), migration and pilots (step 10), PostgreSQL (steps 11-13).
- npm publication. `private: true` stays and no lifecycle scripts are added.
- Changing installed agent definitions, plugin skills or hooks.
- Activating `templates/dayflow/.claude/`.
- Automatic permission setup: `init`, `update` and `rollback` never touch permissions.
- `defaultMode`, `bypassPermissions`, `auto` mode, sandbox settings, `disableBypassPermissionsMode`.
- Writing managed settings or the registry. Managed policy is read only.
- Changing the command renderer (`tools/workflow/command-render.mjs`) or contract section 7 renderings, unless Q4 decides otherwise.
- Editing `tools/workflow/claude-settings.mjs` or any collector app file. They are listed in `tools/workflow/collector.mjs:33`, and any change would alter the F-05 collector version and force a collector switch on update.
- **F-03, partly out of scope.** This step verifies live, in the CLI, that settings under `CLAUDE_CONFIG_DIR` are actually used (a permission rule taking effect is the proof). The F-03 checks in VS Code and the telemetry capture under `CLAUDE_CONFIG_DIR` stay `pending` with that exact gate, unless the owner extends scope.

## 2. Design

### 2.1 Profile content

**Where it lives.** A shipped data file, `tools/cli/permission-profile.v1.json`, added explicitly to `package.json` `files`. Today the list ships only `tools/cli/*.mjs` (package.json:16), so the JSON needs its own entry, as `config-defaults.v1.json` has at package.json:17.

**Shape.** `{ "schema_version": 1, "profile_version": "1", "rules": [ { "list": "allow"|"ask"|"deny", "rule": "...", "scopes": ["project","user"], "reason": "..." } ] }`. Every rule carries a written reason. The profile's sha256 (over LF-normalized text) is recorded on apply.

**How the docs' rules shape the profile (D001 sections 2-4):**
- Rules are checked deny, then ask, then allow, and lists merge across scopes. So **ask** rules are how we keep the boundary even when a user's own broader allow exists elsewhere. **Allow** rules are narrow. Anything not allowed already prompts in Manual mode.
- A `*` matches any text, and the space before it matters, so `Bash(git diff *)` does not match `git diff-index`. Rules with no `*` are exact.
- In a compound command every part must be allowed.
- The docs say patterns that try to constrain arguments are fragile. So deny rules are a backstop and are always paired with a broader ask rule.
- `PowerShell(...)` rules use the same shape and are case-insensitive, with aliases canonicalized.

**Allow** (Bash, plus `PowerShell(...)` forms where the program is the same):
- **git read:** `git status`, `git status *`, `git diff`, `git diff *`, `git log *`, `git show *`, `git rev-parse *`, `git ls-files *`, `git merge-base *`, `git branch --show-current`, `git fetch`, `git fetch *`. Read-only git is largely built in already; listing it keeps behaviour explicit and also covers PowerShell.
- **git local writes:** `git add *`, `git commit *`, `git switch *`, `git checkout -b *`, `git restore --staged *`.
- **gh read:** `gh pr view *`, `gh pr checks *`, `gh pr list *`, `gh run view *`, `gh run list *`.
- **Kordrun read-only:** `kordrun status`, `kordrun status *`, `kordrun doctor`, `kordrun doctor *`, `kordrun version`, `kordrun version *`, `kordrun report *`, `kordrun permissions status *`, `kordrun permissions preview *`.
- **Edit (project scope only):** `Edit(/**)`. In project and local settings `/` anchors at the project root (D001 section 5), and `Edit` covers Write and NotebookEdit. Protected paths (`.git`, `.claude`, settings files) still prompt.
- **Read, Glob, Grep, Agent and Skill** get no rules, because they need no approval inside the project.

**Ask:**
- `git push`, `git push *`.
- `gh pr create *`, `gh pr close *`.
- `git reset --hard`, `git reset --hard *`.
- `git clean *`.
- `git branch -D *`, `git branch -d *`, `git branch --delete *`.
- `git checkout -- *`, `git rebase *`, `git commit --amend *`.
- `rm *`.
- `kordrun permissions apply *`, `kordrun permissions remove *`, `kordrun init *`, `kordrun update *`, `kordrun rollback *`, `kordrun remove *`. Claude must not widen its own permissions or change the installation unprompted.
- PowerShell: `Remove-Item *`, plus the git, gh and kordrun forms above.
- Reads of `.env` files: `Read(.env)`, `Read(.env.*)`. A bare name matches at any depth in ask rules.

**Deny** (publication and irreversible remote actions):
- `npm publish`, `npm publish *`.
- `git push --force *`, `git push -f *`, `git push --force-with-lease *`.
- `gh release create *`, `gh pr merge *`, `gh repo delete *`, `gh repo edit *`.
- User credential stores: `Read(~/.ssh/**)`, `Read(~/.aws/**)`, `Read(~/.config/gh/**)`, `Read(~/.npmrc)`, `Read(~/.docker/config.json)`. A Read deny also blocks Edit and Write.
- These deny rules are tiered per Q3.

**Never in the profile:** `Bash`, `Bash(*)`, `PowerShell`, `PowerShell(*)`. Also no wildcard on an interpreter or shell: `node *`, `npx *`, `python *`, `bash *`, `sh *`, `pwsh *`, `powershell *`, `cmd *`, `npm run *`. A test enforces this list.

**Generated parts.** These hold machine-specific absolute paths, so they are never in the shipped file and never committed:
- **Runtime rule.** The skills call `node "<plugin-root>/tools/workflow/plugin-runtime.mjs" ...` (plugin/docs/AUDIT.md:13, plugin/skills/commit/SKILL.md:21). The plugin root is the installed `<config_home>/skills/kordrun` (`tools/cli/lifecycle.mjs:228`). The rule is `Bash(node <plugin-root>/tools/workflow/plugin-runtime.mjs *)`, plus the PowerShell form: a wildcard after a fixed script path, not after `node`. Which path spellings and quoting actually match is found in spike S0 (section 5). The path stays the same across `kordrun update` and `rollback`, so the rule stays valid.
- **Configured-check rules.** Section 2.6.

**Where rules land.** Default project scope is `<repo-root>/.claude/settings.local.json`, carrying the static profile (project rules), the runtime rule and the configured-check rules. Optional `--scope user` uses `<config_home>/settings.json` and carries the static rules marked `user` (no `Edit`) plus the runtime rule; configured checks are never written at user scope. Nothing is ever written to the shared, committed `.claude/settings.json`: it would publish absolute paths and commit one machine's choices to every contributor. The default scope is Q2.

### 2.2 CLI surface

The new command is `kordrun permissions <action>`, wired in `tools/cli/main.mjs`: OPTIONS (main.mjs:21-27), ACCEPTS (main.mjs:30-37), HANDLERS (main.mjs:39-43), USAGE (main.mjs:45-63), and the positional allow-list at main.mjs:161.

```
kordrun permissions preview [--project D] [--scope project|user] [--settings F] [--remove] [--home D] [--config-home D] [--json]
kordrun permissions apply   --plan-hash H [same location flags]
kordrun permissions remove  [--plan-hash H] [same location flags]
kordrun permissions status  [same location flags]
```

**Flags:**
- `--project` defaults to the git top level of the current directory. Project scope outside a repository is a usage error.
- `--settings` is accepted only with `--scope user`, like the telemetry `--settings` (`lifecycle.mjs:218-221`).
- `apply` without `--plan-hash` is exit 2 (`plan-hash-required`).
- `remove` takes an optional `--plan-hash` from `preview --remove`.

**Plan hash.** sha256 of canonical JSON built from:
- the target path (pathKey);
- the sha256 of the current settings bytes, or `absent`;
- the sha256 of the record bytes, or `absent`;
- the profile sha256;
- the desired rule list;
- the managed-policy digest;
- the configuration sha256.

Apply recomputes it. Any difference is `plan-stale`, exit 1, nothing written.

**Preview output.** It lists only Kordrun's own changes:
- `+ allow Bash(git status)`: to add.
- `= allow ... (already present, not owned)`: kept, recorded `before: present`.
- `- allow ... (owned, no longer in profile)`.
- `reformat: true` when re-serializing changes formatting.
- `file: created|existing`, the target path and scope, `plan-hash`, and `next: kordrun permissions apply ... --plan-hash <H>`.

**Rejected alternative:** a full-file diff. Settings can hold credentials (`env`, `apiKeyHelper`), and the telemetry module also never prints foreign values (claude-settings.mjs:2-3).

**JSON.** `details.permissions = { scope, target, plan_hash, profile:{version,sha256}, add[], present[], remove[], drifted[], skipped_commands[], managed:{status, rules_only, shadowed[]}, reformat, file_created }`. `printText` (main.mjs:102-123) gets a permissions branch. Refusal and warning messages stay redacted by `redactResult` (main.mjs:76-82). `details` lists exact rule strings and the target path, as an accepted exception like `next`, because the user must see the exact change. Live evidence redacts them.

**Exit codes**, same as main.mjs:62:
- 0: ok (preview, status, or apply and remove including no-op).
- 1: refused, nothing changed.
- 2: usage.
- 3: not installed. Preview and apply need the installation for the plugin root. Status and remove work from the record alone.
- Codes 4-7 are unused.

**Outcomes:** `previewed`, `applied`, `unchanged`, `removed`, `checked`.

### 2.3 Ownership record and file safety

**Location.** `<kordrun-home>/permissions/<first 16 hex of sha256(pathKey(target))>.json`, outside every repository. The home comes from `homeOf` (`lifecycle.mjs:111-116`). `apply` and `remove` hold `withHomeLock` (`tools/cli/state.mjs:247-257`).

**Schema:**

```
{ kind: "kordrun-permissions-record", schema_version: 1, target, scope, project_root|null,
  profile_version, profile_sha256, config_sha256|null, plugin_root,
  created: { dir: bool, file: bool, permissions: bool, lists: { allow, ask, deny } },
  entries: [ { list, rule, origin: "static"|"runtime"|"command:<id>", before: "absent"|"present" } ],
  pending: null | { add: [...], remove: [...] } }
```

The record holds only strings Kordrun wrote.

**Apply:**
- Rules are appended to `permissions.<list>` in a fixed order, keeping existing order, foreign keys and foreign entries.
- An identical rule that already exists is recorded `before: present` and is never removed later.
- Owned rules that the new profile no longer contains are removed if still present.
- Re-running with no change leaves bytes and record untouched.

**Remove:**
- Deletes owned `before: absent` entries that are still present in their recorded list.
- An entry that is missing, edited into a different string, or moved to another list counts as user-changed: it is kept and reported in `drifted`.
- Empty containers the record says Kordrun created are deleted.
- A file Kordrun created is deleted only if it becomes `{}`.
- A second remove is a no-op.
- Limit, documented: a byte-identical rule the user adds later cannot be told apart from Kordrun's.

**Crash safety.** Re-use the telemetry pattern, re-implemented in a new module (the file must not change, see exclusions):
- bounded `lstat` read of a regular file, no links, at most 1 MiB (claude-settings.mjs:100-104);
- a temporary file and rename only if the live bytes still equal the planned bytes (claude-settings.mjs:147-159);
- a pending record written before the rename and the clean record after it (claude-settings.mjs:204-218).

A rerun of `apply` or `remove` finishes a pending record. If the live file changed during the rename window: `settings-changed`, exit 1, nothing written. If the record can't be finalized: `record-not-finalized`, exit 1, with `next: rerun`.

**Parsing and formatting:**
- Parse with `parseJson` (`tools/workflow/config-json.mjs:107`), which catches duplicate keys.
- Refused as `settings-invalid` (exit 1, nothing written): invalid UTF-8 or JSON, comments, duplicate keys, a non-object root, a non-object `permissions`, a non-array list.
- Non-string list items are left untouched.
- A BOM and CRLF are kept. The telemetry module drops the BOM and keeps CRLF (claude-settings.mjs:110, 137); step 8 keeps both.
- Output uses 2-space indentation, and preview reports `reformat`.

**Project-scope extras:**
- `git check-ignore` must report `.claude/settings.local.json` as ignored, else refuse `settings-not-ignored` and point to `.git/info/exclude`. Kordrun never edits `.gitignore`.
- A tracked file is refused as `settings-tracked`.
- `.claude/` is created (one level) only if absent, and recorded.

**User-scope extras.** A missing config folder refuses `settings-dir-missing`, as telemetry does (claude-settings.mjs:186-188).

**Record handling:**
- One record per target. A record whose `target` differs is `record-mismatch`.
- A malformed record is `record-invalid`. Status reports it, and apply and remove refuse.
- `kordrun remove` (uninstall) keeps `<home>/permissions/`, warns `permissions-records-kept`, and `permissions remove` still works afterwards. The implementer checks what lifecycle `remove` deletes (`lifecycle.mjs:1022`).

### 2.4 Managed policy and config home

**What is read (read-only, injectable for tests):**
- Windows: `C:\Program Files\ClaudeCode\managed-settings.json` and `managed-settings.d\*.json` (alphabetical; hidden and non-`.json` files ignored), plus `HKLM\SOFTWARE\Policies\ClaudeCode` value `Settings` and the HKCU fallback (used only when no admin source exists), read via `reg query` through the injected `exec`.
- Linux: `/etc/claude-code/...`.
- macOS: unsupported, consistent with the contract's windows/linux scope.
- Tests inject `deps.managedRoot` and a registry stub. Live runs read the host's real sources.

**Refuse:**
- `allowManagedPermissionRulesOnly: true` → `managed-rules-only`, because the profile would be ignored.
- A managed source that exists but can't be read or parsed → `managed-unreadable`. The policy can't be established, and there is no override flag.

**Warn and report in status:**
- Profile allow rules exactly matched or tool-wide shadowed (`Bash`, `Bash(*)`, `PowerShell`, `PowerShell(*)`) by a deny or ask in managed, user or shared-project settings. Only profile rule names are printed, never managed values.
- A `defaultMode` of `dontAsk`, `plan` or `bypassPermissions` in any readable scope.
- Launch flags (`--settings`, `--setting-sources`, `--allowedTools`) can't be seen; the docs say so.

**Config home (F-03).** User scope resolves the target through the existing `configHomeOf` (`lifecycle.mjs:118-136`: flag, then `installation.json`, then `CLAUDE_CONFIG_DIR`, then the default), via `settingsOf` (`lifecycle.mjs:218-221`). If `CLAUDE_CONFIG_DIR` is set and differs from the installation's `config_home`, user scope refuses `config-home-mismatch`, because Claude would read a different file. The guard (`KORDRUN_REQUIRE_OVERRIDES`) refuses default target locations through `guardPath` (`lifecycle.mjs:100-106`).

### 2.5 Interaction with telemetry and `init`

- Telemetry edits only `env` and its own record under `<data-dir>/collector/telemetry-setup.json` (collector.mjs:169). Permissions edit only `permissions.{allow,ask,deny}` with a separate record in the home.
- **Rejected alternative:** sharing a settings writer by refactoring `claude-settings.mjs`. It would change the collector identity (collector.mjs:33).
- Both use compare-before-rename. A test applies telemetry setup, then permissions apply, then reverts each in both orders, and the other's keys survive.
- `init` gets no permissions flag and no side effect. A `next:` hint in the docs only.

### 2.6 Configured checks (the "separate reviewed change" named in contract section 7)

**What changes in the contract.** The config still grants nothing by itself. Rules are derived only by an explicit `kordrun permissions apply --project`, after a preview the user has seen. The contract gets a section 7 note to that effect.

**Derivation:**
- Load the configuration through `loadConfig` and `resolveCommandArgv` (`tools/workflow/config-loader.mjs:408, 1432`) for the current OS. An invalid configuration refuses with the loader headline.
- An unconfigured repository gets no command rules, and preview says so.
- For each command, the base rule is `Bash(<argv joined by spaces>)` and `PowerShell(<same>)`. With `extra_args: true`, a ` *` variant is added too.

**Skipped with a warning** (`skipped_commands[]`):
- An argv element containing a space, `*`, a quote or a backslash at the end, since a rule can't express it literally.
- An `argv[0]` that is a shell, or an interpreter running inline code: `bash|sh|pwsh|powershell|cmd` with `-c`, `-Command` or `/c`; `node -e`; `python -c`.
- Rationale: a committed config file must not turn into an approved inline script.

**Whether the rendered lines match is unknown and must be measured.** What agents run:
- POSIX: `cd -- '<dir>' && 'npm' 'run' 'check'` (command-render.mjs:75).
- Git Bash: the same, prefixed `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` (command-render.mjs:11, 74). D001 section 3 says allow rules match past only some safe assignments.
- PowerShell: `Set-Location -LiteralPath '<dir>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & 'npm' 'run' 'check'; $kordrunOk = $?; if (...) { exit ... }` (command-render.mjs:12, 68-69). Every statement must be allowed.

Spike S0 (section 5) settles which rule shapes match, before the derivation is frozen. Any extra rules S0 shows are needed (for example an exact `Set-Location -LiteralPath '<abs project path>' -ErrorAction Stop`) must be exact and project-specific, never wildcards over cmdlets or assignments. If no narrow shape works for a shell form, Q4 applies.

**Staleness.** `status` reports `stale` when the configuration's sha256 differs from the record. Rules are never updated silently.

## 3. Acceptance criteria

### Fixture tests (no real services, no Claude sessions, isolated temporary directories; AGENTS.md:28-31)

1. **Profile file.** It validates against its schema. Every rule has a reason and valid syntax. The forbidden list (section 2.1) is absent. No `defaultMode`, bypass or sandbox keys. Every boundary command in section 2.1 is in ask or deny, in both Bash and PowerShell forms. Every allow rule is tested against the boundary set, so that no boundary command is covered only by an allow rule.
2. **Packaging.** `package.json` `files` lists the profile. It is in `npm run pack:local` output and in the `release:pack` tarball manifest. No task audit, record or settings file is packaged.
3. **Preview is read-only.** Settings, record folder and home are byte-identical before and after. Output lists the exact rules. The plan hash is stable for unchanged inputs and changes when any input changes. A secret marker in `env` or `apiKeyHelper` never appears in the output.
4. **Apply.** Without `--plan-hash` it is exit 2. It adds only the listed rules and keeps foreign keys, their order, foreign rules, CRLF and BOM. A pre-existing identical rule is recorded `present`. A second apply leaves bytes and record unchanged (`unchanged`).
5. **Stale preview and changes.**
   - Settings or record changed after preview → `plan-stale`, exit 1, bytes unchanged.
   - Settings changed during apply (injected before the rename) → `settings-changed`, unchanged.
   - A retry with a fresh preview then succeeds.
6. **Malformed input.** Each of these refuses with exit 1, writes nothing and creates no record: invalid JSON, comments, duplicate keys, non-object root, non-object `permissions`, non-array list, a link target, more than 1 MiB, non-UTF-8.
7. **Remove.**
   - Only owned, still-present entries are removed.
   - Pre-existing entries are kept.
   - Edited and moved entries are kept and reported.
   - Created containers are deleted, and a created file only if it ends up `{}`.
   - A second remove is a no-op.
   - Remove works after `kordrun remove` uninstalls.
   - `preview --remove` plus `remove --plan-hash` refuses when the input is stale.
8. **Crash.** Failures injected at the pending-record write, the settings rename and the finalize (the `failNextRenameTo` style in `tools/workflow/collector.test.mjs:1342`). A rerun of apply or remove converges with no duplicate entries and no leftover temporary files.
9. **Managed policy** (managed root and registry stub injected):
   - `allowManagedPermissionRulesOnly` → `managed-rules-only`.
   - A malformed managed file or drop-in → `managed-unreadable`.
   - A managed deny overlapping a profile allow → a warning naming the profile rule only.
   - Drop-in merge order holds.
   - HKCU is ignored when an admin source exists.
10. **Configured checks.**
    - Windows and Linux variants are derived.
    - `extra_args` gives the wildcard variant.
    - Shell or inline-code argv0 and argv that can't be expressed literally are skipped with reasons.
    - An unconfigured repository gives no command rules.
    - An invalid configuration refuses with the loader headline.
    - A configuration change shows `stale` in status.
    - Final rule shapes follow S0.
11. **Scopes.**
    - Project scope writes `<root>/.claude/settings.local.json`, and refuses an unignored or tracked file.
    - User scope uses the resolved config home; `--settings` is accepted only there.
    - `config-home-mismatch` when `CLAUDE_CONFIG_DIR` differs.
    - The guard refuses default locations.
12. **Coexistence.** Telemetry and permissions edits leave each other intact in both orders. The home lock refuses a concurrent apply (`kordrun-locked`).
13. **CLI.** Usage errors, ACCEPTS, exit codes, the `--json` shape, text output and message redaction behave as specified. `init` leaves settings untouched (snapshot). `kordrun remove` keeps records and warns.
14. **No collateral change.** `tools/workflow/claude-settings.mjs`, the other `COLLECTOR_APP_FILES` and `command-render.mjs` are unchanged in the diff. `collectorVersion` equals the step 7 value. This is a review criterion, plus an assertion in an existing collector-version test if one fits.

### Live checks (Windows 11 host and WSL2 Ubuntu, isolated, disposable)

15. **Install.** The final candidate's tarball is installed with `npm install -g --offline --ignore-scripts` into an isolated prefix, then `kordrun verify --release-hash` and `kordrun init --no-collector` into a temporary home and config home, on both platforms.
16. **Disposable repository.** It has a local bare remote, a `kordrun.config.json` with a harmless `check` command (`npm run check`, whose script exits 0), and `.claude/settings.local.json` ignored via `.git/info/exclude`. Run preview, apply with the hash, then status.
17. **Allowed cases run** in `claude -p` with `--output-format stream-json` and a logging-only PermissionRequest hook from `--settings`:
    - `git status`, `git diff`, `git add`, `git commit -m`, `git switch -c`;
    - the configured check in each available shell tool (Bash/POSIX and Git Bash on Windows, PowerShell on Windows, bash on Linux);
    - a read-only runtime call (`node <plugin-root>/tools/workflow/plugin-runtime.mjs` with a read-only subcommand);
    - `kordrun status`.

    Evidence for each: a tool_use, a result, and no hook entry.
18. **Boundary cases are asked or blocked.**
    - Asked (hook entry, then denied by `-p`): `git push` to the bare remote, `gh pr create`, `git reset --hard`, `git clean -fd`, `git branch -D`, `rm -rf <scratch>`, and `Remove-Item` on Windows.
    - Denied with no hook entry, with a `permission_denials` entry: `git push --force`, `npm publish`. Stand-in: the package is `private: true` and `npm_config_registry` points to an unreachable `127.0.0.1` port.
    - `gh` runs with no token, against a bogus host.
19. **Baseline.** The same allowed cases run with no profile show prompts or denials, so the profile is shown to cause the difference.
20. **Removal.** `permissions remove` restores the settings bytes exactly when nothing else changed. A foreign rule added before apply survives. Status is clean afterwards.
21. **F-03 (CLI).** A user-scope apply into a temporary `CLAUDE_CONFIG_DIR` takes effect in a session started with that variable. A mismatch case is refused.
22. **Records.** `claude --version` on each platform, node, the OS build, PowerShell and Git Bash versions, and the shell tool used per call. Each row is marked live or fixture. Owner Claude files and real settings are byte-unchanged (isolation hashes, as in step 7 evidence 015 lines 7-8).

### Delivery

23. `npm run check` passes locally. One PR to `main` stays open. The required Linux and Windows checks pass on the final head, with equal `release_hash` (reported in the PR, not claimed in the snapshot).

## 4. Code map and ownership

**Implementer A: profile and rule derivation.**
- Owns `tools/cli/permission-profile.v1.json` (new) and `tools/cli/permission-rules.mjs` (new).
- Interfaces:
  - `loadProfile(pkgRoot) -> { version, sha256, rules: [{ list, rule, scopes, reason }] }`, which throws `KordrunError('profile-invalid')`.
  - `validateRule(text) -> null | problem`.
  - `forbiddenRule(text) -> boolean`.
  - `runtimeRules({ pluginRoot, platform }) -> [{ list: 'allow', rule, origin: 'runtime' }]`.
  - `commandRules({ repositoryRoot, platform, env }) -> { configured, config_sha256, rules: [{ list: 'allow', rule, origin: 'command:<id>' }], skipped: [{ id, reason }] }`, which throws `KordrunError('config-invalid')` with the loader headline.
  - `desiredRules({ scope, profile, runtime, commands }) -> [{ list, rule, origin }]`: deduplicated, deterministic order.

**Implementer B: settings engine and CLI.**
- Owns `tools/cli/permissions-settings.mjs` (new), `tools/cli/permissions.mjs` (new handler), `tools/cli/main.mjs`, `tools/cli/lifecycle.mjs` (remove keeps `permissions/` and warns; export `homeOf`, `configHomeOf`, `settingsOf` and `guardPath` for reuse) and `package.json` (the `files` entry and new test files in `scripts.test`).
- Interfaces:
  - `readTarget(path) -> { exists, raw, settings, bom, newline }`.
  - `planApply({ settings, record, desired }) -> { add, present, remove, nextRecord, reformat }`.
  - `planRemove({ settings, record }) -> { remove, drifted, nextRecord|null }`.
  - `planHash(inputs) -> hex`.
  - `applyPermissions(path, { recordPath, desired, expectedHash, meta, hooks })`.
  - `removePermissions(path, { recordPath, expectedHash, hooks })`.
  - `readManagedPolicy({ platform, managedRoot, exec }) -> { status: 'absent'|'present'|'unreadable', rules_only, deny, ask, sources }`.
  - `shadowedRules(desired, scopes)`.
  - `recordPathFor(home, target)`.
  - `hooks.beforeRename` and `hooks.afterPending` are test seams.
  - New deps for `main()`: `managedRoot` and the existing `exec`.

**Test writer.**
- Owns `tests/permission-profile.test.mjs`, `tests/permissions-settings.test.mjs` and `tests/kordrun-permissions.test.mjs` (all new), additions to `tests/kordrun-fixtures.mjs`, and the profile assertion in `tests/package.test.mjs`.
- Also owns the live driver `docs/tasks/2026-12-08-step8-permission-profiles/live/run-permissions-live.mjs` and its hook logger. The driver is not packaged, since `docs/tasks` is excluded.

**Coordinator.** Runs S0 and the live runs, owns the evidence, and dispatches the docs updater for the docs in section 5.

A and B share only the interfaces above. B imports A's module, and A never imports B's.

## 5. Verification

**S0, live trial before implementation is frozen.** Gated on Q1. It runs `claude -p` with a hand-written `--settings` file of candidate rules and the logging hook, in a disposable repository, on Windows (both shell tools) and Linux once Claude is available. It measures:
- whether `Bash(npm run check)` matches the quoted POSIX line and the Git Bash line with the MSYS prefix;
- which `PowerShell(...)` rules, if any, make the full rendered PowerShell line run without a prompt;
- which plugin-root spellings match the runtime call (backslashes, slashes, quotes).

The result is saved as `evidence/0NN-s0-rule-matching.md` and becomes decision D-S0, which fixes the rule shapes in `permission-rules.mjs` or triggers Q4.

**Tests and checks:**
- The three new test files (section 4).
- `npm run check`.
- `npm run release:pack`, recording `release_hash`. Because the collector app files are unchanged, `collector_version` stays the same and update needs no collector switch.

**Live script outline:**
1. Fresh clone of the frozen candidate, then release pack.
2. A temporary npm prefix, Kordrun home, config home and disposable repo per platform, with the KORDRUN_* overrides and guard set. Inherited `CLAUDE*`, `ANTHROPIC*` (except the chosen auth), `KORDRUN*`, `DAYFLOW*` and `OTEL*` variables are removed, as in step 6 evidence 008 lines 6-12.
3. Baseline sessions, then preview, apply, the allowed and boundary sessions, remove, and the F-03 session.
4. Per case it records: the prompt, the tool name, the command text (redacted), the result kind, hook hit yes/no, and `permission_denials`.
5. Isolation hashes before and after.
6. Summary table in the evidence 015 style.

**Docs to update** (docs updater):
- `docs/USER_WORKFLOWS.md`: a new "Permission profile" subsection under "Packaged command line" with copyable preview, apply, status and remove lines, troubleshooting, and when Claude still asks. The ask cases to list: unmatched compound parts, wrappers, other path spellings, protected paths, ask rules, managed policy, workspace trust for project allow rules, `-p` denials, commands over 10,000 characters, `find -exec`, the shell tool used, the Git Bash prefix, and stale configuration.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: a step 8 checklist and an F-03 status note.
- `README.md`, plus `AGENTS.md` and `CLAUDE.md` kept consistent (both currently say step 8 is not delivered: AGENTS.md:20, CLAUDE.md).
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: section 7 note, plus section 12 row 263.
- `docs/CONFIG_LOADER.md` if it lists consumers.

**Audit layout** in `docs/tasks/2026-12-08-step8-permission-profiles/`:
- `plan/` (draft, critique, final), `decisions` (D-S0, Q answers);
- `evidence/` (S0, `npm run check`, release identity, live Windows, live Linux, isolation);
- `live/` (driver and redacted raw logs), `outcomes/` (numbered final report plus hashed outcome record per plugin/docs/OUTCOMES.md).

## 6. Owner questions

**Q1. Claude sign-in and Linux availability for live runs.** WSL2 has no `claude` installed.
- Options:
  - (a) Sign in once interactively inside a temporary `CLAUDE_CONFIG_DIR` on each platform, and install Claude Code in WSL2 into an isolated prefix at the Windows version, 2.1.337.
  - (b) An API key or token in the run environment only, never recorded.
  - (c) The default signed-in home with `--setting-sources project,local` plus `--settings`, as in step 6 evidence 008.
- Recommendation: (a). It is fully isolated and also exercises F-03. With (c), project-scope criteria 16-20 still run, but user scope and F-03 (criterion 21) stay pending, and transcripts land in your real `~/.claude/projects`.

**Q2. Default target scope.**
- Options:
  - (a) Project-local `.claude/settings.local.json` by default, with user scope as an opt-in for static and runtime rules only.
  - (b) User scope by default.
  - (c) Project-local only, no user scope.
- Recommendation: (a). It limits the effect to repositories you opt in, keeps machine paths out of committed files, and still offers a user-level option.

**Q3. Ask versus deny split.**
- Options:
  - (a) Deny publication, repository visibility or deletion, force push and `gh pr merge`; ask for normal push, PR create, local destructive git commands and `rm`/`Remove-Item`.
  - (b) Ask for everything; deny nothing.
  - (c) Also deny `git reset --hard`, `git clean` and `rm -rf`.
- Recommendation: (a). The workflow must still be able to push and open PRs with your approval. Merging is never automatic (AGENTS.md:39), and npm publication is not planned.

**Q4. If S0 shows a rendered configured-check line can't be matched by narrow rules** (most likely the PowerShell suffix or the Git Bash MSYS prefix):
- Options:
  - (a) Keep the renderer, document that configured checks prompt in that shell, require that at least one shell tool per platform passes, and record a follow-up.
  - (b) Amend the renderer and contract section 7 in this step, re-running shell probes.
  - (c) Add broader rules (rejected by the request).
- Recommendation: (a). A renderer change affects verification evidence, shell probes and the contract. If no shell tool on Windows passes, stop and come back to you.
