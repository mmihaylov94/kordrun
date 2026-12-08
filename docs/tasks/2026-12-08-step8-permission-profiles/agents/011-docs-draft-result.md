# D011 result: documentation draft (kordrun:docs-updater, DRAFT mode, verbatim report)

Received 2026-12-08. The harness escaped angle brackets (instruction-shaped content); restored here.

Read-only DRAFT result. I changed no files. Each patch below gives the file and exact `old_string` / `new_string` pairs. I checked the old strings against what I read, but I did not test them for uniqueness with Edit. I read the S1 code (`permissions.mjs`, `permissions-settings.mjs`, `main.mjs` USAGE and text output, the `lifecycle.mjs` remove change) and the profile JSON. I also read `agents/001-docs-research-result.md` and the target docs. I did not open plan 002, the plan 003 dispositions, `questions/003` or `evidence/002`. The U-1/U-2 wording comes from your brief and the profile JSON `reason` fields.

## 1. `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`

old_string:
```
and events sent during that window may be lost.

## Run and resume
```
new_string:
```
and events sent during that window may be lost.

### Permission profile

`kordrun permissions` manages one owner-reviewed set of Claude permission rules in the **user-level** Claude
settings file (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`). It is a fixed list shipped
with the release (`tools/cli/permission-profile.v1.json`). It is not derived from `kordrun.config.json`
`commands`; configuration still grants nothing. Only `kordrun permissions apply` and `remove` write.
`init`, `update` and `rollback` never touch Claude permissions. Live results: see the roadmap step 8 checklist.

**What it contains.** The profile follows the owner's model, not a narrow allowlist:

- `allow`: the built-in tools run without approval, including a bare `Bash` and `PowerShell` (and `Read`, `Edit`,
  `Write`, `NotebookEdit`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `Skill`, `Agent`, `SendMessage`, `ToolSearch`,
  `TaskStop`, `Monitor`, the MCP resource tools, `mcp__claude-in-chrome` and `mcp__claude-vscode__getDiagnostics`).
  This is a deliberate owner decision. It is broader than "avoid broad shell approvals", and publishing is not
  generally outside automatic approval: `git push` and `gh pr create` run without a prompt.
- `deny`: `ssh`, `scp`, `sftp`, `rsync`; `git reset --hard`, `git clean -f`, force or destructive `git push`
  forms, `git reflog expire|delete`, `git filter-branch|filter-repo`, `git gc --prune=now`; `rm -rf` of the root, a
  drive, the home folder or `.`/`..`, and the PowerShell equivalents; disk formatting and wiping
  (`mkfs`, `dd of=`, `shred`, `format`, `diskpart`, `cipher /w`, `Format-Volume` and similar); `npm publish`,
  `npm unpublish`, `gh repo delete`.
- `ask`: recursive deletes (`rm -r`, `Remove-Item -Recurse`, `rmdir /s`); commands that discard work
  (`git checkout --`, `git restore`, `git stash drop|clear`, `git branch -D`, forced `switch`/`worktree remove`);
  `gh release delete`, `gh issue delete`, `gh api -X DELETE`; registry deletion (`reg delete`, `Remove-ItemProperty`).

`kordrun permissions preview` shows every rule. Rules are text patterns (see the limits below).

**Commands.**

```sh
kordrun permissions status                         # read-only: target, owned rules, drift, managed policy, notes
kordrun permissions preview                        # exact plan; prints a plan hash and the next command
kordrun permissions apply --plan-hash <hash>       # writes only if nothing changed since the preview
kordrun permissions preview --remove               # plan for removing what Kordrun added
kordrun permissions remove [--plan-hash <hash>]    # the hash is optional for remove
kordrun permissions preview --settings <file>      # a different settings file (also for apply, remove, status)
```

```powershell
$env:CLAUDE_CONFIG_DIR = "C:\path\to\claude-config"   # the directory your Claude uses; unset means ~/.claude
```

`--config-home D` and `--home D` locate the installation. Without `--settings`, the target must be the file Claude
reads in this environment, or the command refuses (`config-home-mismatch`). With `--settings`, a file Claude does
not read by default is accepted with the warning `settings-not-default`: Claude uses it only when started with that
file. `preview` and `apply` need an installation (exit 3 otherwise); `status`, `remove` and `preview --remove`
need only the Kordrun home. `--json` lists everything. In text output, more than 10 rules that are already present
collapse into one count line.

**What apply and remove keep.** Only `permissions.allow`, `permissions.deny` and `permissions.ask` change. Every
other key, its order and every foreign rule stay. A rule that is already in the file before `apply` is recorded as
not owned and `remove` never deletes it. A rule you edit, move or delete after `apply` is reported as drifted
(`!` in the text output) and left alone, and a duplicated owned rule is reported and kept. A rule that conflicts
with a rule in another list is reported, never changed. If a plan would re-render the file, `preview` shows
`reformat: true` (2-space indentation; a BOM and CRLF line ends are kept). A file or empty list that `apply`
created is deleted by `remove` when it is empty again. **Limit:** ownership is recorded by list and exact rule
text, so a rule you add later with exactly the same text in the same list as an owned rule cannot be told apart
from it. `remove` deletes it when it appears once. Ownership records are in `<kordrun-home>/permissions/` and
never in a repository.

**Repeatable.** `apply` on an already-applied file reports `unchanged`. After a release with a changed profile,
`status` shows `profile outdated`; run `preview` and `apply` again to add new rules and remove owned rules that
left the profile. `kordrun remove` keeps `<kordrun-home>/permissions/`, warns `permissions-records-kept` and
prints one `kordrun permissions remove --settings <target>` line per record. Run them before `npm uninstall -g
kordrun`; the rules stay in the Claude settings otherwise.

**Troubleshooting by reason code.** A refusal changes nothing (exit 1; `plan-hash-required` is a usage error,
exit 2).

| Reason | Meaning and next step |
| --- | --- |
| `plan-hash-required` | `apply` needs `--plan-hash` from `preview`. |
| `plan-stale` | The settings file, record, profile or managed policy changed after the preview. Run `preview` again. |
| `settings-changed` | The settings file changed during the write; nothing was written. Preview again. |
| `record-not-finalized` | The write or its record did not complete. Preview and run the command again to finish. |
| `settings-invalid` | The settings file is not valid JSON, has comments or duplicate keys, a non-array rule list, is a link, or is over 1 MiB. Fix it, then preview. |
| `settings-dir-missing` | The folder of the settings file does not exist. Start Claude once with this configuration, or pass `--settings`. |
| `config-home-mismatch` | The resolved file is not the one Claude reads here. Set `CLAUDE_CONFIG_DIR` or pass `--settings`. |
| `settings-not-default` | Warning only: `--settings` names a file Claude reads only when launched with it. |
| `record-invalid` | The ownership record is unreadable or invalid. Inspect `<kordrun-home>/permissions`. |
| `record-mismatch` | The record at this location belongs to another settings file. `status` shows its target. |
| `managed-rules-only` | Managed settings set `allowManagedPermissionRulesOnly`, so Claude ignores user-level rules. `apply` refuses. |
| `managed-unreadable` | A managed source exists but could not be read or parsed. `apply` refuses; ask the administrator. |
| `permissions-records-elsewhere` | Warning: records exist for other settings files. Run `status --settings <target>` for each. |
| `permissions-records-kept` | Warning from `kordrun remove`; see above. |

**When Claude can still ask or refuse.** Packaged rules cannot guarantee that Claude never asks for approval. The
statements below are documented by Anthropic, not observed by Kordrun. "Bare Bash allow" means the profile's
`Bash` rule.

- `ask` rules: deny is checked first, then ask, then allow, so a matching ask rule prompts even under a bare
  `Bash` allow; the profile's own ask rules rely on this (https://code.claude.com/docs/en/permissions).
- `deny` rules block in every mode, and a deny at any level cannot be overridden by an allow at another
  (permissions, permission-modes: https://code.claude.com/docs/en/permission-modes).
- Protected paths (`.git`, `.claude`, `.vscode`, `.idea`, shell and git config files and similar) are prompted in
  `default` and `acceptEdits` mode and denied in `dontAsk` (permission-modes). The docs do not say that a bare
  `Bash` or `Edit` allow covers them.
- Managed policy outranks user settings. `allowManagedPermissionRulesOnly` makes user rules be ignored
  (https://code.claude.com/docs/en/managed-settings). Kordrun reads managed files and, on Windows, the registry
  sources. Server-managed settings are invisible to it.
- Stricter project, local or launch settings (`--disallowedTools`, `--settings`, `--permission-mode`) apply above
  or beside the user file (https://code.claude.com/docs/en/settings). Kordrun cannot see launch flags.
- `claude -p` denies anything that would prompt (https://code.claude.com/docs/en/headless).
- Commands over 10,000 characters always prompt, and unparseable commands and unquoted globs on write-capable
  flags can prompt (permissions). The docs do not say whether a bare `Bash` allow removes these prompts.
- `find` with `-exec`, `-delete`, `-rm` or `-fprint`, and `watch`, `setsid`, `ionice` and `flock`, prompt under a
  prefix rule (permissions). The docs do not say whether a bare `Bash` allow removes these prompts.
- Output redirection targets are checked against Edit rules and protected paths (permissions). The docs do not
  say how this interacts with a bare `Bash` allow.

**Text-pattern limit.** Bash and PowerShell rules match command text, not the program. Variants such as
`bash -c 'rm -rf ...'`, `/bin/rm`, or `powershell -Command ...` run through Bash are not matched by the deny and
ask patterns (permissions, "What a Bash rule doesn't match"). Use sandboxing for enforcement that does not depend on
the command text.

Live results: see the roadmap step 8 checklist.

## Run and resume
```

## 2. `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md`

(a) Updated line.

old_string: `Updated: 2026-12-07.`
new_string: `Updated: 2026-12-08.`

(b) Status line.

old_string: `Next: close the pending step 5, 6 and 7 gates, then step 8. The project config name`
new_string: `Step 8 (task 2026-12-08-step8-permission-profiles): the owner-reviewed user-level permission profile and the \`kordrun permissions\` commands are implemented and fixture-tested; live Windows and WSL2 runs, VS Code and hosted CI are pending in the step 8 checklist. Next: close the pending step 5, 6, 7 and 8 gates, then step 9. The project config name`

(c) Step 8 progress and checklist.

old_string:
```
See the [permissions documentation](https://code.claude.com/docs/en/permissions).

9. **Complete supported
```
new_string:
```
See the [permissions documentation](https://code.claude.com/docs/en/permissions).

   *Progress (task 2026-12-08-step8-permission-profiles).* Implemented with fixture tests: a static, versioned profile (`tools/cli/permission-profile.v1.json`) following the owner's model (decision U-1: built-in tools including a bare `Bash` and `PowerShell` allowed; deny and ask groups for remote shells, history destruction, disk wiping, publication and recursive or discarding deletes); `kordrun permissions preview|apply|status|remove` for the user-level Claude settings file, with a plan hash, no write without a matching preview, preservation of foreign keys and rules, an ownership record outside repositories, crash-safe writes, a read-only managed-policy check and `CLAUDE_CONFIG_DIR`/`--settings` target resolution; and `kordrun remove` keeping the records with a warning. The profile is not derived from `commands`; configuration still grants nothing. *Departures from the request, by owner decision:* broad tool allows (no narrow shell allowlist) and `git push` and `gh pr create` run without approval (only `npm publish`, `npm unpublish` and `gh repo delete` are denied); `git reset --hard` and `git clean -f` are denied (U-2). Packaged rules cannot guarantee that Claude never asks; the documented cases are in [USER_WORKFLOWS.md](USER_WORKFLOWS.md#permission-profile). *Not delivered:* live Windows and WSL2 acceptance, VS Code and telemetry capture with a custom settings location, and hosted CI. Tests: `tests/permission-profile.test.mjs`, `tests/permissions-settings.test.mjs`, `tests/kordrun-permissions.test.mjs`, `tests/package.test.mjs`. The committed snapshot cannot contain its own hosted CI results.

   **Step 8 checklist.** Status values: `delivered (fixture-tested)`, `delivered (live-checked)`, `delivered (docs-reviewed)`, `pending: <exact gate>`. Live means a command run or a real Claude request on the owner's machine against the frozen candidate, as stated in the row; evidence files are in the [task directory](tasks/2026-12-08-step8-permission-profiles/). Fixture rows assume the named tests pass at the snapshot; the coordinator confirms them against `npm run check`.

   | # | Open item | Implementation | Acceptance check | Fixture / live | Status |
   | --- | --- | --- | --- | --- | --- |
   | 1 | Static profile, validation and hash | `tools/cli/permission-profile.v1.json`, `loadProfile`/`parseProfile` in `permissions-settings.mjs` | `tests/permission-profile.test.mjs` | Fixture | delivered (fixture-tested) |
   | 2 | Preview, apply and remove with a plan hash; refusal when anything changed | `permissions.mjs`, `permissions-settings.mjs` (`plan-hash-required`, `plan-stale`, `settings-changed`) | `tests/permissions-settings.test.mjs`, `tests/kordrun-permissions.test.mjs` | Fixture | delivered (fixture-tested) |
   | 3 | Preservation of foreign settings; ownership of added rules only; drift, duplicates and conflicts reported | `planApply`, `planRemove`, ownership record in `<kordrun-home>/permissions/` | `tests/permissions-settings.test.mjs` | Fixture | delivered (fixture-tested) |
   | 4 | Crash-safe write: pending record, compare-before-rename, finalization | `applyPermissions`, `removePermissions`, `record-not-finalized` | `tests/permissions-settings.test.mjs` (write hooks) | Fixture | delivered (fixture-tested) |
   | 5 | Target resolution: `CLAUDE_CONFIG_DIR`, `--settings`, `config-home-mismatch`, `settings-not-default` | `claudeSettingsFile`, `settingsOf` | `tests/kordrun-permissions.test.mjs` | Fixture | delivered (fixture-tested) |
   | 6 | Managed policy read, rules-only refusal | `readManagedPolicy` (files, drop-in directory, Windows registry through PowerShell); server-managed settings are invisible | `tests/permissions-settings.test.mjs` | Fixture. Real managed sources not exercised | delivered (fixture-tested); pending: live Windows registry read |
   | 7 | `init`, `update` and `rollback` never touch permissions; `kordrun remove` keeps records and warns | `permissionsRecordsKept` in `lifecycle.mjs` | `tests/kordrun-permissions.test.mjs`, `tests/package.test.mjs` | Fixture | delivered (fixture-tested) |
   | 8 | Real Claude requests on Windows 11 (terminal): allow, ask and deny honoured with the applied profile; preview, apply, remove round trip on an isolated config directory | Isolated `CLAUDE_CONFIG_DIR`, frozen candidate | Applied rules, a real request for each list, remove restores the file | pending: live Windows and WSL2 runs |
   | 9 | The same on WSL2 Linux (POSIX paths, no managed registry) | As row 8 | As row 8 | pending: live Windows and WSL2 runs |
   | 10 | VS Code reads the custom settings location and honours the profile (F-03) | `CLAUDE_CONFIG_DIR` in the extension | Real request and capture | pending: VS Code and telemetry capture runs |
   | 11 | Telemetry setup and permissions apply on one custom settings file (F-03) | `telemetry setup --settings`, `permissions apply --settings` | Both entries present, foreign keys preserved, each revert independent | pending: live Windows and WSL2 runs; telemetry message text: follow-up FU-1 |
   | 12 | Docs and supported behavior | USER_WORKFLOWS "Permission profile", this checklist, README, AGENTS.md, CLAUDE.md, config contract sections 7 and 12 | Documentation review | pending: documentation review of the final snapshot |
   | 13 | Hosted CI on the final head | Required Linux and Windows checks | Hosted: reported in the pull request | pending: required Linux and Windows checks on the final PR head (reported in the pull request) |

9. **Complete supported
```

(d) F-03 row. old_string:
```
identify unsupported combinations without claiming effective capture. |
```
new_string:
```
identify unsupported combinations without claiming effective capture. Status (step 8): the CLI part is implemented and fixture-tested (`kordrun permissions` with `CLAUDE_CONFIG_DIR` and `--settings`, mismatch refusal, foreign settings preserved); live CLI runs are pending (step 8 checklist rows 8, 9 and 11); VS Code and telemetry capture are pending (row 10); the telemetry message text is follow-up FU-1. Not closed. |
```
This assumes the old string is unique. The F-03 row's own closing text is the only match I saw.

## 3. README.md, AGENTS.md, CLAUDE.md

README.md line 17.

old_string: `the permissions rollout (step 8), a Linux service (step 9)`
new_string: `a Linux service (step 9)`

Then append to the end of that same line:

old_string: `and hosted CI results are in the pull request.` (end of line 17; the first occurrence is the last sentence)
new_string: `and hosted CI results are in the pull request. Permission profiles (step 8: \`kordrun permissions preview|apply|status|remove\`, user-level, static, applied only by explicit \`apply\`) are fixture-tested; live acceptance is recorded in the roadmap step 8 checklist and is pending until it says otherwise.`

If `and hosted CI results are in the pull request.` is not unique in README, anchor on `accepted in isolated live runs (roadmap step 7 checklist), and hosted CI results are in the pull request.`

AGENTS.md line 20.

old_string: `Permission profiles (step 8), a Linux service (step 9)`
new_string: `Permission profiles (step 8) are fixture-tested (\`kordrun permissions\`; static, user-level, applied only by explicit \`apply\`); live acceptance is recorded in the roadmap step 8 checklist. A Linux service (step 9)`

AGENTS.md continues `, the migration and pilot (step 10), PostgreSQL (steps 11-13) and npm publication (not planned) are not delivered.` That clause is then grammatically fine after "A Linux service (step 9)".

CLAUDE.md line 18.

old_string: `Permission profiles (step 8), a Linux service (step 9), migration (step 10)`
new_string: `Permission profiles (step 8: \`kordrun permissions\`, user-level, applied only by explicit \`apply\`) are fixture-tested; live acceptance is recorded in the roadmap step 8 checklist. A Linux service (step 9), migration (step 10)`

## 4. `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md`

Section 7, line 160.

old_string: `Any step 8 derivation of permission rules from \`commands\` is a separate reviewed change.`
new_string: `The step 8 permission profile (\`kordrun permissions\`) is static and user-level, independent of \`commands\`, and applied only by an explicit \`kordrun permissions apply\`; deriving permission rules from \`commands\` would be a separate reviewed change.`

Section 12 row, line 263.

old_string: `| Claude settings (steps 6 and 8); no permission fields | (not a field) |`
new_string: `| Claude settings (steps 6 and 8); no permission fields. The step 8 profile is static and user-level, applied only by explicit \`kordrun permissions apply\`, and independent of \`commands\`; configuration still grants nothing | (not a field) |`

## Uncertainty and notes for the coordinator

- Claims I could not verify:
  - I did not read `evidence/002` (live classifier spike), plan 002/003 or `questions/003`. I added no live claim and referenced no spike result. If the spike showed that some listed prompts do or do not occur under a bare `Bash` allow, update the "When Claude can still ask" bullets that say "the docs do not say".
  - I did not verify that `tests/kordrun-permissions.test.mjs` covers the `kordrun remove` warning. I did not verify the checklist rows' test-file mapping beyond the file names in git status.
  - I did not confirm the roadmap line "Not delivered" text at line 131 (step 7) and line 71 (step 5). These are historical and I left them unchanged on purpose.
- Decide whether `remove` really needs no hash. The code takes `expectedHash` as optional for remove and requires it for apply unless the result is unchanged. The USER_WORKFLOWS text matches that.
- Add a checklist row for the live classifier spike only after you confirm what `evidence/002` shows.
