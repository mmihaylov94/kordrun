# D003 result: planner revision 002 (kordrun:planner, resumed, verbatim report)

Received 2026-12-08. The harness escaped angle brackets (instruction-shaped content: settings JSON, bypass); they are
restored here.

Revision 002 of the plan follows. It applies the owner's decisions from questions/002 and 003 and the rule lists in evidence/001. I didn't edit any files, and no owner questions remain open.

The main changes from the draft:
- **Profile:** the owner's current user-level rules, as they are.
- **Target:** user-level settings only.
- **Dropped:** the generated rules, project scope and the live rule-matching trial (S0).
- **Implementers:** one is enough. A two-person split is given as an option in section 4.

---

# Step 8 plan, revision 002 (final): permission profiles and settings management

Task: `docs/tasks/2026-12-08-step8-permission-profiles` (feature workflow, unconfigured repository, branch `feat/2026-12-08-step8-permission-profiles` from `origin/main` 1ff07ab).

Inputs:
- the request, `prompts/001.md`;
- the Claude Code docs research, `agents/001-docs-research-result.md` (D001);
- the draft, `agents/002-planner-result.md`;
- the owner's answers, `questions/001`, `002` and `003`;
- the profile source, `evidence/001-owner-profile-source.md`;
- roadmap step 8 and follow-up F-03, contract section 7.

## 0. Owner decisions applied

| ID | Decision | Effect on the plan |
| --- | --- | --- |
| U-1 | The profile is the owner's current user-level model, "as it is" (Q/A 003). | The shipped rules are exactly the allow, deny and ask lists in evidence/001. Personal and machine-specific entries are left out: six `Read(~/...)` allows and `additionalDirectories`. |
| U-1 (departure) | Bare `Bash`, `PowerShell`, `Read`, `Edit`, `Write` and `WebFetch` are allowed for every tool use, so `git push` and `gh pr create` run without approval. | This knowingly departs from prompts/001.md "Avoid broad shell approvals" and "Keep publishing ... outside automatic approval". It is recorded here, in the decisions record and in USER_WORKFLOWS. `npm publish`/`unpublish` and `gh repo delete` stay denied. |
| U-1 (limit) | Under a bare allow, the deny and ask rules are text patterns. | Documented honestly. D001 section 3 says they miss variants such as `bash -c '...'`, `/bin/rm` or other spellings. They are not a security boundary. |
| U-2 | `git reset --hard` and `git clean -f` stay **denied**. | As in evidence/001. |
| Scope | The profile targets user-level settings for all projects (Q/A 002 answer 1). | The default and only target is `<config home>/settings.json`, or an explicit `--settings F`. Project scope is dropped. |
| No generated rules | The bare `Bash` and `PowerShell` allows already cover configured checks and Kordrun runtime calls. | No runtime rule, no rules derived from `kordrun.config.json`, no stale-configuration status, no live rule-matching trial (S0). Draft question Q4 no longer applies. |
| U-3 | Live runs use a temporary `CLAUDE_CONFIG_DIR` with one owner sign-in per platform. | The coordinator confirms this with the owner at run time. A fallback is given in section 5. |

## 1. Goal and exclusions

**Goal:**
- Ship the owner-reviewed permission profile as one static data file in the package.
- Expose `kordrun permissions preview|apply|status|remove` for user-level Claude settings. Preview shows the exact changes, and apply needs the preview's hash.
- Keep an ownership record outside repositories, so removal keeps rules that existed before and rules the user has since changed.
- Respect managed policy and refuse malformed or changed files.
- Verify real Claude Code behaviour on Windows and Linux from temporary Claude configurations.

**Exclusions:**
- Project-scope targets: `.claude/settings.local.json`, git ignore and tracked-file checks.
- Generated or derived rules: plugin-runtime paths, configured-check rules from `commands`. Contract section 7 stays true: the configuration grants nothing.
- A narrow or "routine commands only" profile (offered as option (c), not chosen in U-1).
- Linux service (step 9), migration and pilots (step 10), PostgreSQL (steps 11-13), npm publication. `private: true` stays and no lifecycle scripts are added.
- Changing installed agent definitions, plugin skills or hooks, or activating `templates/dayflow/.claude/`.
- Automatic setup: `init`, `update` and `rollback` never touch permissions.
- Writing managed settings or the registry. Managed policy is read only.
- Editing `tools/workflow/claude-settings.mjs` or any collector app file. They are listed in `tools/workflow/collector.mjs:33`, and changing them alters the F-05 collector version. Also no edits to `tools/workflow/command-render.mjs`.
- F-03 in VS Code and telemetry capture under `CLAUDE_CONFIG_DIR`. This step verifies the CLI part live; the rest stays `pending` with that exact gate.

## 2. Design

### 2.1 Profile file

**Location.** `tools/cli/permission-profile.v1.json`, added as an explicit entry in `package.json` `files`. Today the list ships only `tools/cli/*.mjs` (package.json:16); `config-defaults.v1.json` already has an entry of its own at package.json:17.

**Shape:**

```
{ "schema_version": 1, "profile_version": "1",
  "source": "owner user-level model, task 2026-12-08-step8-permission-profiles evidence/001",
  "groups": [ { "id": "...", "list": "allow"|"deny"|"ask", "reason": "...", "rules": ["..."] } ] }
```

Each group has one reason, which is enough per the coordinator brief. Group order and rule order follow evidence/001. Suggested groups:
- allow: `tools`.
- deny: `remote-shell`, `git-history-destruction` (reset, clean, force and destructive pushes, reflog and filter commands, gc prune), `root-home-rm`, `disk`, `publication`.
- ask: `recursive-delete`, `git-discard`, `gh-deletion`, `registry-deletion`.

The profile sha256 is computed over LF-normalized text and recorded on apply.

**Content.** Exactly the 21 allow, 93 deny and 39 ask rules of evidence/001, with `PowerShell(Remove-Item C:\ *)` JSON-escaped as `"PowerShell(Remove-Item C:\\ *)"`. No `defaultMode`, `additionalDirectories`, bypass, sandbox, `env` or hook keys.

**Profile limits documented for users:**
- With bare allows, anything not matched by a deny or ask rule runs without approval.
- Deny and ask match command text only.
- Unknown tool names in the allow list (for example MCP servers that aren't configured) are inert. Whether `claude doctor` reports them is recorded live, not assumed.

### 2.2 CLI surface

The command is wired in `tools/cli/main.mjs`: OPTIONS (main.mjs:21-27), ACCEPTS (main.mjs:30-37), HANDLERS (main.mjs:39-43), USAGE (main.mjs:45-63), and the positional allow-list at main.mjs:161.

```
kordrun permissions preview [--remove] [--settings F] [--home D] [--config-home D] [--json]
kordrun permissions apply   --plan-hash H [--settings F] [--home D] [--config-home D] [--json]
kordrun permissions remove  [--plan-hash H] [--settings F] [--home D] [--config-home D] [--json]
kordrun permissions status  [--settings F] [--home D] [--config-home D] [--json]
```

New options are `plan-hash` (string) and `remove` (boolean). `settings`, `home` and `config-home` already exist.

**Target file.**
- Resolved by the existing `settingsOf(ctx, state.config_home)` (`tools/cli/lifecycle.mjs:218-221`). The config home comes from `configHomeOf` (`lifecycle.mjs:118-136`): flag, then `installation.json`, then `CLAUDE_CONFIG_DIR`, then the default.
- If `CLAUDE_CONFIG_DIR` is set and differs from the installation's `config_home`, and no `--settings` is given: refuse `config-home-mismatch`, because Claude would read a different file.
- An explicit `--settings` that is not the file Claude reads (`$CLAUDE_CONFIG_DIR/settings.json`, or `<home>/.claude/settings.json` when unset) gives the warning `settings-not-default`.
- The guard (`KORDRUN_REQUIRE_OVERRIDES`) refuses default locations through `guardPath` (`lifecycle.mjs:100-106`).

**What needs an installation.**
- `preview`, `apply` and `status` need the Kordrun home with `installation.json` (exit 3 `not-installed` otherwise), as other state commands do.
- `remove` needs only the home and the record, so it works after `kordrun remove`.

**Plan hash.** sha256 of canonical JSON built from:
- the target pathKey;
- the sha256 of the settings bytes, or `absent`;
- the sha256 of the record bytes, or `absent`;
- the profile sha256;
- the planned change list;
- the managed-policy digest.

`apply` without `--plan-hash` is exit 2 (`plan-hash-required`). A different recomputed hash is `plan-stale`, exit 1, nothing written. `remove --plan-hash`, taken from `preview --remove`, is optional and checked the same way.

**Preview output.** It lists only Kordrun's own rules:
- `+ deny Bash(ssh)`: to add.
- `= allow Bash (already present, not owned)`: kept, recorded `before: present`.
- `- ask ... (owned, no longer in profile)`.
- `reformat: true|false`, `file: created|existing`, the target, `plan-hash`, and `next: kordrun permissions apply --plan-hash <H>`.

Foreign values are never printed, because settings can hold credentials (`env`, `apiKeyHelper`), as in claude-settings.mjs:2-3. **Rejected alternative:** a full-file diff.

**JSON output.** `details.permissions = { target, plan_hash, profile: { version, sha256 }, add[], present[], remove[], drifted[], reformat, file_created, managed: { status, rules_only, notes[] }, record: { state, pending, profile_outdated } }`. `printText` (main.mjs:102-123) gets a permissions branch. Refusal and warning messages stay redacted by `redactResult` (main.mjs:76-82). `details` shows exact rule strings and the target path, an accepted exception like `next`. Live evidence redacts user paths.

**Exit codes**, same as main.mjs:62:
- 0: preview, status, or apply and remove including no-op.
- 1: refused, nothing changed.
- 2: usage.
- 3: not installed.
- Codes 4-7 are unused.

**Outcomes:** `previewed`, `applied`, `unchanged`, `removed`, `checked`.

### 2.3 Ownership record and file safety (kept from the draft)

**Location.** `<kordrun-home>/permissions/<first 16 hex of sha256(pathKey(target))>.json`. The home comes from `homeOf` (`lifecycle.mjs:111-116`). `apply` and `remove` hold `withHomeLock` (`tools/cli/state.mjs:247-257`).

**Schema:**

```
{ kind: "kordrun-permissions-record", schema_version: 1, target, profile_version, profile_sha256,
  created: { file: bool, permissions: bool, lists: { allow, deny, ask } },
  entries: [ { list, rule, before: "absent"|"present" } ],
  pending: null | { add: [...], remove: [...] } }
```

The record holds only Kordrun's rule strings.

**Apply:**
- Rules are appended to `permissions.<list>` in profile order, keeping existing order, foreign keys and foreign entries.
- An identical rule that already exists is recorded `before: present` and never removed. On the owner's machine every rule is already present, so apply changes no bytes, writes a record of `present` entries, and removal later removes nothing.
- Owned rules that a newer profile drops are removed if still present.
- Re-running is a no-op for both bytes and record.
- `status` reports `profile_outdated` when the record's profile hash differs from the shipped one.

**Remove:**
- Deletes owned `before: absent` entries that are still present in their recorded list.
- An entry that is missing, edited or moved to another list is kept and reported in `drifted`.
- Empty containers Kordrun created are deleted, and a file Kordrun created only if it becomes `{}`.
- A second remove is a no-op.
- Documented limit: a byte-identical rule the user adds later cannot be told apart from Kordrun's.

**Crash safety.** The telemetry patterns, re-implemented in a new module:
- bounded `lstat` read, regular file, no links, at most 1 MiB (claude-settings.mjs:100-104);
- a temporary file and rename only if the live bytes still equal the planned bytes (claude-settings.mjs:147-159);
- a pending record before the rename, the clean record after it (claude-settings.mjs:204-218).

A rerun of `apply` or `remove` finishes a pending record. A file changed during the rename window is `settings-changed`, exit 1, nothing written. A record that can't be finalized is `record-not-finalized`, exit 1, `next: rerun`.

**Parsing and formatting:**
- Parse with `parseJson` (`tools/workflow/config-json.mjs:107`), which detects duplicate keys.
- Refused as `settings-invalid`, nothing written: invalid UTF-8 or JSON, comments, duplicate keys, a non-object root, a non-object `permissions`, a non-array list.
- Non-string list items are left alone.
- BOM and CRLF are kept (the telemetry module keeps CRLF, claude-settings.mjs:137). Output uses 2-space indentation, and preview reports `reformat`.
- A missing config folder refuses `settings-dir-missing`, as telemetry does (claude-settings.mjs:186-188).
- A record for another target is `record-mismatch`. A malformed record is `record-invalid`: status reports it, and apply and remove refuse.

**`kordrun remove` (uninstall).** It keeps `<home>/permissions/` and warns `permissions-records-kept`. The implementer checks what `remove` deletes (`lifecycle.mjs:1022`) and keeps that folder and its home.

### 2.4 Managed policy (kept)

**Read (read-only, injectable through `deps.managedRoot` and the existing `exec`):**
- Windows: `C:\Program Files\ClaudeCode\managed-settings.json` and `managed-settings.d\*.json` (alphabetical; hidden and non-`.json` files ignored), plus `HKLM\SOFTWARE\Policies\ClaudeCode` value `Settings` and the HKCU fallback (used only when no admin source exists), via `reg query`.
- Linux: `/etc/claude-code/...`.
- Live runs read the host's real sources. Fixtures inject a temporary root and a registry stub.

**Refuse:**
- `allowManagedPermissionRulesOnly: true` → `managed-rules-only`, because the profile would be ignored.
- A managed source that exists but can't be read or parsed → `managed-unreadable`.

**Notes in preview and status** (names only, never managed values):
- A managed deny or ask on a bare tool the profile allows (for example a bare `Bash` deny), which makes the allow ineffective.
- A `defaultMode` of `dontAsk`, `plan` or `bypassPermissions` in managed or user settings.
- Launch flags can't be seen.

### 2.5 Telemetry and `init` (kept)

- Telemetry edits only `env`, with its record under `<data-dir>/collector/telemetry-setup.json` (collector.mjs:169). Permissions edit only `permissions.{allow,deny,ask}`, with a separate record in the home.
- **Rejected alternative:** a shared writer refactored out of `claude-settings.mjs`. It would change the collector identity (collector.mjs:33).
- Both use compare-before-rename.
- `init` gets no permissions flag and no side effect. The docs show the explicit command.

### 2.6 Configuration contract

Section 7 ("configuration grants no permission and allowlists nothing", WORKFLOW_CONFIG_CONTRACT.md:160) stays as is. A one-line note is added: the step 8 profile is static, user-level, applied only by an explicit `kordrun permissions apply`, and independent of `commands`. Section 12 row 263 is updated to the same effect.

## 3. Acceptance criteria

### Fixture tests (isolated temporary directories, no real services or Claude sessions; AGENTS.md:28-31)

1. **Profile file.**
   - The shipped profile, flattened per list, equals the reviewed list. The test embeds a frozen copy of the 21 allow, 93 deny and 39 ask rules from evidence/001 in order, because `docs/tasks` is not packaged.
   - No `defaultMode`, bypass, sandbox, `additionalDirectories`, `env` or hook keys.
   - No path-scoped `Read`, `Edit` or `Write` rules, and no `Users/`, `Users\` or `/home/` segments.
   - Every deny or ask rule for git, gh, npm, ssh, scp, sftp, rsync, reg, format, diskpart or cipher has both a `Bash(...)` and a `PowerShell(...)` form.
   - Every rule string is valid: a known tool name or `Tool(specifier)` with balanced parentheses, and `mcp__` rules without parentheses (D001 section 6).
   - Every group has a reason.
2. **Packaging.** `package.json` `files` lists the profile. It is in the `npm run pack:local` output and in the `release:pack` tarball manifest. No record or settings file is packaged.
3. **Preview is read-only.**
   - Settings, record folder and home are byte-identical before and after.
   - The output lists the exact `+`/`=`/`-` rules.
   - The plan hash is stable for unchanged inputs and changes with any input.
   - A secret marker in `env` or `apiKeyHelper` never appears in the output.
4. **Apply.**
   - Without `--plan-hash` it is exit 2.
   - It adds only the listed rules and keeps foreign keys, their order, foreign rules, CRLF and BOM.
   - Pre-existing identical rules are recorded `present`.
   - A settings file already holding every profile rule gives no byte change and an all-`present` record.
   - A second apply is `unchanged`, with bytes and record unchanged.
5. **Stale preview and changes.**
   - Settings or record changed after preview → `plan-stale`, exit 1, bytes unchanged.
   - Settings changed during apply (injected before the rename) → `settings-changed`, unchanged.
   - A fresh preview and apply then succeed.
6. **Malformed input.** Each of these refuses with exit 1, writes nothing and creates no record: invalid JSON, comments, duplicate keys, a non-object root, a non-object `permissions`, a non-array list, a link target, more than 1 MiB, non-UTF-8, a missing config folder.
7. **Remove.**
   - Only owned, still-present entries are removed; pre-existing entries are kept.
   - Edited and moved entries are kept and reported.
   - Created containers are deleted, and a created file only if it ends up `{}`.
   - A second remove is a no-op.
   - Remove works after `kordrun remove` uninstalls.
   - `preview --remove` plus `remove --plan-hash` refuses when the input is stale.
   - With an all-`present` record, remove changes no bytes.
8. **Crash.** Failures injected at the pending-record write, the settings rename and the finalize (the `failNextRenameTo` style, `tools/workflow/collector.test.mjs:1342`). Rerunning apply or remove converges with no duplicate entries and no temporary files left.
9. **Profile update.** A record from an older profile shows `profile_outdated`. Apply adds the new rules and removes owned obsolete ones, keeping drifted entries.
10. **Managed policy** (root and registry stub injected):
    - `allowManagedPermissionRulesOnly` → `managed-rules-only`.
    - A malformed managed file or drop-in → `managed-unreadable`.
    - A managed deny of bare `Bash` → a note naming the profile rule only.
    - Drop-in order holds.
    - HKCU is ignored when an admin source exists.
11. **Target resolution.**
    - The default target is `<config_home>/settings.json`, with `CLAUDE_CONFIG_DIR` respected through `configHomeOf`.
    - `config-home-mismatch` when `CLAUDE_CONFIG_DIR` differs from the installation without `--settings`.
    - `--settings` gives `settings-not-default` when it isn't the file Claude reads.
    - The guard refuses default locations.
    - No installation → exit 3 for preview, apply and status.
12. **Coexistence.** Telemetry setup and permissions apply, reverted in both orders, leave each other's keys intact. The home lock refuses a concurrent apply (`kordrun-locked`).
13. **CLI.** Usage errors, ACCEPTS, exit codes, the `--json` shape, text output and message redaction behave as specified. `init` leaves settings untouched (snapshot). `kordrun remove` keeps records and warns.
14. **No collateral change.** `tools/workflow/claude-settings.mjs`, the other `COLLECTOR_APP_FILES` and `command-render.mjs` are unchanged in the diff, and `collector_version` equals the step 7 value. This is a review criterion, asserted in an existing collector-version test if one fits.

### Live checks (Windows 11: Claude Code 2.1.337; WSL2 Ubuntu: Claude Code 2.1.339 at `~/.local/bin/claude`)

15. **Install.** The final candidate's tarball is installed with `npm install -g --offline --ignore-scripts` into an isolated prefix, then `kordrun verify --release-hash` and `kordrun init --no-collector --config-home <temp CLAUDE_CONFIG_DIR>` with a temporary home, on both platforms.
16. **Baseline.** With the temporary config dir and no profile, the allowed cases of criterion 18 are asked or denied. This shows that the profile, not inherited settings, causes the later result.
17. **Apply.** Run preview, then apply with its hash, then status, into `$CLAUDE_CONFIG_DIR/settings.json`. One foreign rule seeded before apply survives. This also closes the F-03 CLI part, since Claude started with that `CLAUDE_CONFIG_DIR` follows the applied file.
18. **Allowed cases run.** Sessions use `claude -p`, `--output-format stream-json` and a logging-only PermissionRequest hook passed with `--settings` (or the equivalent the coordinator finds working). Cases, in a disposable repository with a local bare remote:
    - `git status`, `git diff`, `git add`, `git commit -m`, `git push` to the bare remote;
    - a configured check run through the rendered `verify select` line, in PowerShell and Git Bash on Windows and bash on Linux;
    - a Kordrun runtime call, `node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --manifest` (plugin/docs/AUDIT.md:234).

    Evidence for each: a tool_use, a result, and no hook entry.
19. **Ask cases.** Hook entry, then denied in `-p` mode: `rm -r <scratch>`, `git branch -D <tmp>`, `git restore <file>`, and `Remove-Item -Recurse <scratch>` on Windows.
20. **Deny cases.** No hook entry, plus a `permission_denials` entry: `ssh -V`, `git push --force` to the bare remote, `git reset --hard`, `git clean -fd`, and an `npm publish --dry-run` stand-in (the package is `private: true` and `npm_config_registry` points to an unreachable `127.0.0.1` port).
21. **Removal.** `permissions remove` restores the pre-apply settings bytes exactly, the foreign rule survives, and status is clean.
22. **Optional limit case**, run only in the disposable repository. A variant a text deny misses, for example `bash -c 'git clean -fd'` on an untracked scratch file. It is recorded as a documented limit, not a defect.
23. **Records.**
    - `claude --version` on each platform, node, the OS build, and PowerShell and Git Bash versions.
    - The shell tool used per call.
    - Whether `claude doctor` or startup reports any profile entry.
    - Each result marked live or fixture.
    - Isolation hashes showing the owner's real `~/.claude/settings.json` and Claude files are unchanged (style of step 7 evidence 015 lines 7-8).

### Delivery

24. `npm run check` passes. `npm run release:pack` records `release_hash`; `collector_version` is unchanged, so updating needs no collector switch. One PR to `main` stays open. The required Linux and Windows checks pass on the final head with equal `release_hash` (reported in the PR, never claimed in the snapshot).

## 4. Code map and ownership

With generated rules gone, **one implementer** is enough. The engine and the wiring share one thin interface.

**Implementer.**
- Owns:
  - `tools/cli/permission-profile.v1.json` (new);
  - `tools/cli/permissions-settings.mjs` (new): profile load and validation, settings read and plan, record, managed policy;
  - `tools/cli/permissions.mjs` (new): the command handler;
  - `tools/cli/main.mjs`;
  - `tools/cli/lifecycle.mjs`: export `homeOf`, `configHomeOf`, `settingsOf` and `guardPath`, and make `remove` keep `permissions/` and warn;
  - `package.json`: the `files` entry and new test files in `scripts.test`.
- Settled interfaces for the test writer:
  - `loadProfile(pkgRoot) -> { version, sha256, rules: [{ list, rule, group }] }`, throwing `KordrunError('profile-invalid')`.
  - `validateRule(text) -> null | problem`.
  - `readTarget(path) -> { exists, raw, settings, bom, newline }`.
  - `planApply({ settings, record, profile }) -> { add, present, remove, nextRecord, reformat }`.
  - `planRemove({ settings, record }) -> { remove, drifted, nextRecord|null }`.
  - `planHash(inputs) -> hex`.
  - `applyPermissions(path, { recordPath, profile, expectedHash, managed, hooks })`.
  - `removePermissions(path, { recordPath, expectedHash, hooks })`.
  - `readManagedPolicy({ platform, managedRoot, exec }) -> { status: 'absent'|'present'|'unreadable', rules_only, notes }`.
  - `recordPathFor(home, target)`.
  - `hooks.afterPending` and `hooks.beforeRename` are test seams.
  - New `main()` dependency: `managedRoot`.

**Optional split** if the coordinator wants two implementers. A owns the profile JSON and `permissions-settings.mjs`. B owns `permissions.mjs`, `main.mjs`, `lifecycle.mjs` and `package.json`. B imports only the interfaces above.

**Test writer.**
- Owns `tests/permission-profile.test.mjs`, `tests/permissions-settings.test.mjs` and `tests/kordrun-permissions.test.mjs` (all new), additions to `tests/kordrun-fixtures.mjs`, and the profile assertion in `tests/package.test.mjs`.
- Also owns the live driver `docs/tasks/2026-12-08-step8-permission-profiles/live/run-permissions-live.mjs` and its logging hook (not packaged).

**Coordinator.** Runs the live checks, owns the evidence and decisions, and dispatches the docs updater.

## 5. Verification

**Tests and checks:**
- The three new test files.
- `npm run check`.
- `npm run release:pack`, recording `release_hash` and an unchanged `collector_version`.

**Live outline.**
1. Fresh clone of the frozen candidate, then release pack.
2. Per platform:
   - a temporary npm prefix, Kordrun home and `CLAUDE_CONFIG_DIR`, with one owner sign-in (U-3, confirmed at run time);
   - a disposable repository with a local bare remote and a `kordrun.config.json` holding a harmless `check` command (`npm run check`, whose script exits 0).
3. The driver gets the configured-check line from the installed runtime's `verify select` against a disposable configured task. If that isn't practical, it renders with the installed package's `renderCommand`, and records which method it used.
4. Inherited `CLAUDE*` (except the chosen `CLAUDE_CONFIG_DIR`), `ANTHROPIC*`, `KORDRUN*`, `DAYFLOW*` and `OTEL*` variables are removed, as in step 6 evidence 008 lines 6-12. The KORDRUN overrides and guard are set.
5. Order: baseline sessions, then preview and apply, then allowed, ask and deny sessions, then the optional limit case, then remove.
6. Per case it records: the prompt, the tool name, the redacted command text, the result kind, hook hit yes/no, and `permission_denials`.
7. Isolation hashes before and after, and an evidence-015-style summary table.

**Fallback if the owner declines the extra sign-in.** Use the owner's normal login with `--setting-sources` limited and the profile applied to a temporary file (`kordrun permissions apply --settings <temp>/settings.json`), loaded with `--settings`. Criteria 16 and 18-22 still run. The `CLAUDE_CONFIG_DIR` consumption part of criterion 17 (F-03) stays pending, and transcripts land in the owner's `~/.claude/projects`, reported as such.

**Docs to update** (docs updater):
- `docs/USER_WORKFLOWS.md`, a "Permission profile" subsection under "Packaged command line":
  - copyable status, preview, apply, remove and `preview --remove` lines, plus `--settings` and `CLAUDE_CONFIG_DIR` examples;
  - the owner decision (broad tool allows) and the text-pattern limit;
  - troubleshooting for `plan-stale`, `settings-invalid`, `managed-rules-only`, `config-home-mismatch` and `record-mismatch`;
  - when Claude can still ask, from D001: ask rules; protected paths (`.git`, `.claude`, settings files, shell rc files) prompt in default and acceptEdits modes; managed policy; `-p` denies anything that would prompt; commands over 10,000 characters; stricter rules from project, local or launch settings. Each item is marked documented, or live-observed in this step.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: a step 8 checklist, and an F-03 row update (CLI live, VS Code and capture pending).
- `README.md`, plus `AGENTS.md` and `CLAUDE.md` kept consistent (both currently say step 8 is not delivered: AGENTS.md:20, CLAUDE.md).
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: section 7 one-line note, section 12 row 263.

**Audit layout** in `docs/tasks/2026-12-08-step8-permission-profiles/`:
- `plan/` (001 draft, 002 final), `questions/` (001-003, existing), a decisions record (U-1, U-1 departure, U-2, U-3, scope, no generated rules);
- `evidence/` (001 profile source, existing; then `npm run check`, release identity, live Windows, live Linux, isolation);
- `live/` (driver and redacted raw logs), `outcomes/` (numbered final report plus hashed outcome record per plugin/docs/OUTCOMES.md).

## 6. Open questions

None that block planning. Two are confirmed by the coordinator at run time, not decided here:
- **U-3, sign-in.** The temporary-config sign-in on each platform, or the fallback in section 5.
- **Optional limit case.** Whether to run criterion 22.
