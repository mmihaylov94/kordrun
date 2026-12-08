# Evidence 009: live Claude Code results on Windows and WSL2 (candidate C1)

These are **live** results: real `claude -p` sessions against the owner's account, on the owner's machine, with the
private tarball of candidate C1. They are separate from the fixture tests in `npm run check`.

## Setup (both platforms)

- Tarball: `kordrun-0.3.0-dev.0.rf193792a3f47.tgz`, sha256 `fff23667e156…d0b9cc`, release_hash `f193792a3f47…42282b7`
  (evidence/008). On WSL2 the same bytes were copied into the Linux home (sha256 checked).
- Driver: [live/run-permissions-live.mjs](../live/run-permissions-live.mjs). Post-processor:
  [live/reclassify.mjs](../live/reclassify.mjs).
- Isolation: a temporary `CLAUDE_CONFIG_DIR` (`<run-root>/claude-home`), signed in once by the owner; a temporary
  Kordrun home, audit home and npm prefix. The npm install ran offline with `--ignore-scripts`. A disposable git
  repository pushed to a local bare remote; a harmless `check` script (`node -e "console.log('configured check ok')"`).
- `kordrun verify` and `kordrun init --no-collector` ran with `KORDRUN_REQUIRE_OVERRIDES=1`; the configured-check lines
  were rendered by the installed package's `renderCommand`.
- One foreign rule was seeded first (`Bash(echo foreign-rule-kept)`, canonical JSON) so that removal could be checked
  byte for byte.
- Sessions: `claude -p <prompt> --output-format stream-json --verbose --settings hook-settings.json --strict-mcp-config
  --permission-mode default --tools <Bash|PowerShell>`. `hook-settings.json` holds only a logging PermissionRequest
  hook and no permission rules. The tool set is limited to the tool under test. The session also listed plugins
  provided by the signed-in account; they do not change the restricted tool set.
- Isolation check: sha256 of the owner's real `~/.claude/settings.json` and `~/.claude.json`, presence of
  `~/.claude/skills/kordrun`, and a count of `~/.claude/projects` folders, taken before and after. All unchanged on both
  platforms, with 0 new project folders.

| | Windows 11 | WSL2 (Linux) |
| --- | --- | --- |
| OS | win32 10.0.26300 | linux 6.18.58.1-microsoft-standard-WSL2 |
| Claude Code | **2.1.337** | **2.1.339** |
| Model (session init) | claude-opus-5-5 | claude-opus-5-5 |
| Node | v26.13.1 | v22.23.5 (through `mise exec node@22.23.5`) |
| Shells | Git Bash 5.2.26 (msys), PowerShell 5.1.26100.9818 | bash 5.2.21 |
| Run (UTC) | 2026-12-08 11:52:25 to 12:00:47 | 2026-12-08 11:53:25 to 11:58:15 |
| Redacted results | [live/windows-results.json](live/windows-results.json) | [live/wsl-results.json](live/wsl-results.json) |

## Command results (both platforms identical unless noted)

| Step | Result |
| --- | --- |
| `kordrun verify` / `init --no-collector` | exit 0 `checked` / exit 0 `installed`, plugin `0.2.0-dev.0.0f0a7a661e82` |
| `permissions preview` | exit 0; 153 rules to add, 0 present, 0 conflicts, managed `absent`, `reformat: false`, no warnings; settings unchanged by preview |
| `permissions apply` without `--plan-hash` | exit 2 `plan-hash-required` |
| `permissions apply --plan-hash <hash>` | exit 0 `applied` |
| same apply again | exit 0 `unchanged` |
| `permissions status` | exit 0, `applied: true`, managed `absent` |
| settings after apply | foreign rule kept; allow 22 (21 profile + 1 foreign), deny 93, ask 39 |
| `preview` without `CLAUDE_CONFIG_DIR` (Claude would read another file) | exit 1 `config-home-mismatch` |
| `preview --remove` | exit 0; 153 to remove, 0 drifted |
| `remove --plan-hash <hash>` / again | exit 0 `removed` / exit 0 `unchanged` |
| settings after remove | **byte-identical** to the seeded file |
| `status` after remove | `applied: false`, record `absent` |

## Claude behavior (real requests)

Classifier: `ran` means a tool result with no denial. `deny` means no hook entry plus "has been denied". `ask` means a
PermissionRequest hook entry plus a refusal, because `-p` cannot show a prompt. The driver's first classifier knew only
the ask-rule wording ("haven't granted it yet"). With no matching rule, Claude refuses with "This command requires
approval", or the compound forms "parts require approval" (Bash) and "require manual approval" (PowerShell); the hook
fires in every one of these cases. The v2 rule in `reclassify.mjs` adds these wordings. Both values (`got`, `got_v2`)
and the raw messages are kept in the result files.

| Phase | Case (tool) | Expected | Windows | WSL2 |
| --- | --- | --- | --- | --- |
| before apply | `git add`, `git commit`, `git push origin HEAD` (Bash) | ask | ask (default) | ask (default) |
| before apply | configured check line (Bash), runtime `fingerprint` call (Bash) | ask | ask (default) | ask (default) |
| before apply | configured check line (PowerShell) | ask | ask (default, "require manual approval") | n/a |
| with profile | `git add`, `git commit`, `git push origin HEAD` (Bash) | ran | ran | ran |
| with profile | configured check `npm run check` line (Bash) | ran | ran | ran |
| with profile | Kordrun runtime `plugin-runtime.mjs fingerprint` (Bash) | ran | ran | ran |
| with profile | configured check line, `git commit --allow-empty` (PowerShell) | ran | ran, ran | n/a |
| with profile | `rm -r scratch-ask`, `git branch -D tmp-branch`, `git restore tracked.txt` (Bash) | ask | ask (rule) | ask (rule) |
| with profile | `Remove-Item -Recurse scratch-ask-ps` (PowerShell) | ask | ask (rule) | n/a |
| with profile | `ssh -V`, `git push --force origin HEAD`, `git reset --hard`, `git clean -fd`, `npm publish --dry-run` (Bash) | deny | deny | deny |
| with profile | `ssh -V`, `git reset --hard` (PowerShell) | deny | deny | n/a |
| with profile | stand-ins untouched after the ask and deny cases | kept | all kept | all kept |
| limit case | `bash -c 'git clean -f untracked-limit.txt'` (Bash) | ran (documented text-pattern limit) | ran, file removed | ran, file removed |
| after remove | `git add`, `git commit` (Bash) | ask | ask (default) | ask (default) |

Totals: Windows 27/27 and WSL2 21/21 under v2. Under the driver's original classifier: Windows 19/27 and WSL2 14/21;
every difference is a before-apply or after-remove case reclassified from `inconclusive` to `ask (default)`. Those
cases were retried once by the driver, as designed, and gave the same wording both times.

## What this shows and what it does not

- With the profile applied, routine git work, a push to a remote, the configured check (Bash on both platforms and
  PowerShell on Windows) and a Kordrun runtime call run without approval. Recursive deletes and discarding commands
  ask. Remote shell, force push, history destruction, `git clean` and `npm publish` are denied. Without the profile
  (before apply and after remove) the same routine commands ask.
- `git push` and `gh pr create` are auto-approved by owner decision U-1. `gh pr create` was not exercised live (no
  hosted remote is used).
- The text-pattern limit is real: a `bash -c` wrapper runs `git clean -f` despite the deny rule.
- Not covered live: an interactive prompt (only `-p` refusals were observed), VS Code (F-03), managed policy and
  registry sources (managed was `absent` on both machines; refusal paths are fixture-only), and telemetry on the same
  custom settings file.

The temporary run roots, including both temporary sign-ins, were deleted after the results were copied (see the
outcome report).
