# Candidate, identity and install evidence (L1, L2, L5, L6)

Kind: CLI evidence (coordinator commands on the owner's machine). Not fixture evidence, not VS Code evidence.
`<K>` is a disposable run root under the local temporary folder (deleted at cleanup).

## L1 candidate (AC-25)

- Freeze checkpoint commit: `d623011` (local, decision C-06), cloned fresh into `<K>/src`.
- `node scripts/plugin-package.mjs build` (Windows 11, Node 26.13.1):
  `version 0.2.0-dev.0.d2f83c14b7b2`, `source_hash d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86`,
  `file_count 42`.
- Copied to `<K>/candidate/<source_hash>`; `verify` returned the same version and hash and
  `install_record_sha256 333c1e68559ebc2e86baef3b86e0f53b6bb937320182f6af1ff22fbe8aadad85`.

## L2 repeatable identity (AC-12)

| Build | Line endings in the checkout | source_hash | install_record_sha256 |
| --- | --- | --- | --- |
| Windows clone, default (`core.autocrlf=true`, `.gitattributes` `eol=lf`) | LF | d2f83c14…bfbd86 | 333c1e68…aad85 |
| Windows clone with `.git/info/attributes` `* text eol=crlf` and a re-checkout | CRLF (`file`: "with CRLF line terminators") | d2f83c14…bfbd86 | 333c1e68…aad85 |
| WSL2 Ubuntu (kernel 6.18.58.1-microsoft-standard-WSL2), Node 22.23.5, clone in the Linux file system | LF | d2f83c14…bfbd86 | 333c1e68…aad85 |

In WSL, the Windows-built candidate passed `verify` with the same values, and
`install --artifact <copy> --config-home <tmp>/claude-home` installed it (`unchanged: false`, `config_home_source: flag`).
A repeat returned `unchanged: true`, `CLAUDE_CONFIG_DIR=<tmp>/claude-env install --artifact <copy>` returned
`config_home_source: CLAUDE_CONFIG_DIR`, and `verify` of the installed copy matched. The WSL temporary folder was removed.

## L5 user-scope install (AC-14), Windows

- `install --artifact <K>/candidate/<hash> --config-home <K>/claude-home`: `unchanged: false`, `config_home_source: flag`,
  `leftover_staging: []`; repeated: `unchanged: true`.
- `CLAUDE_CONFIG_DIR=<K>/claude-home-env install --artifact …`: `config_home_source: CLAUDE_CONFIG_DIR`.
- `verify` of both installed copies: same version, hash and install record.
- `claude --version`: `2.1.337 (Claude Code)`. `claude plugin list --json` with `CLAUDE_CONFIG_DIR` set to each home
  (not signed in): exactly one Kordrun entry, `kordrun@skills-dir`, version `0.2.0-dev.0.d2f83c14b7b2`, scope `user`,
  enabled, install path `<home>/skills/kordrun`; the rest are the four built-in plugins (agents-md, plugin-authoring,
  privacy, verbs).
- `<K>/claude-home/settings.json` (disposable): allow `Bash(node:*)`, `Bash(git:*)`, `Bash(claude plugin list:*)`, Agent,
  Read, Write, Edit, Glob, Grep, Skill, SendMessage, ToolSearch; deny `Bash(gh:*)`, `Bash(git push:*)`, WebFetch,
  WebSearch.

## L6 preflight (AC-28)

In a throwaway clone of the configured acceptance project (`kordrun.config.json` committed on `trunk` of a local bare
origin), the installed runtime `<K>/claude-home/skills/kordrun/tools/workflow/plugin-runtime.mjs`:
- `prepare`: `configured: true`, `scratch_dir: .work-scratch`;
- `start preflight-farewell --prompt-file .work-scratch/prompt.md`: branch `feature/2026-12-07-preflight-farewell`,
  task path `work/tasks/2026-12-07-preflight-farewell`, configuration `recorded` (project id `accept-conf`,
  `config/001-resolution.json`), base `origin/trunk`, no blocked roles. Project config and instructions came from the
  consuming checkout, not from the Kordrun source tree.
