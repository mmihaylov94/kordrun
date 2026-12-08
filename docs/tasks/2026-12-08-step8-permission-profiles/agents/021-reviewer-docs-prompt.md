# D021 prompt: code-reviewer (W-reviewer, resume), final documentation review

Read-only. Snapshot C2, content fingerprint 3d01927b0f3d197463c29c03966268c8a095f8a11618aafe2741e600f7f89ca1. Code and
tests are unchanged since your D015 recheck plus the D016/D017 repairs (S3); only documentation changed after that.

Review only the documentation diff against the branch base (`git diff HEAD -- <file>` content; you have no shell, so read
the files): `docs/USER_WORKFLOWS.md` (section "Permission profile"), `docs/WORKFLOW_PLATFORM_ROADMAP.md` (status line,
step 8 progress, step 8 checklist, F-03 row), `README.md`, `AGENTS.md`, `CLAUDE.md`,
`docs/WORKFLOW_CONFIG_CONTRACT.md` (sections 7 and 12).

Check against the code (`tools/cli/permissions.mjs`, `tools/cli/permissions-settings.mjs`, `tools/cli/main.mjs`
USAGE, `tools/cli/permission-profile.v1.json`) and the live evidence
(`docs/tasks/2026-12-08-step8-permission-profiles/evidence/009-live-results.md`):

1. Every copyable command and flag exists with that spelling and behaves as described (status, preview, apply
   --plan-hash, preview --remove, remove, --settings, --home, --json, CLAUDE_CONFIG_DIR); exit codes and reason codes
   named in troubleshooting match the code.
2. Nothing claims more than the evidence: live only where evidence 009 shows it (Windows 11 and WSL2 `claude -p`), with
   VS Code, live managed sources, telemetry on one settings file and hosted CI not claimed; the departures U-1/U-2 are
   stated; the "When Claude can still ask" list is accurate.
3. No personal or machine-specific values, credentials or private paths.
4. Markdown: tables render (equal cell counts), links resolve to existing files and anchors.

Economy: keep the review short; do not re-review code. Report a verdict (pass / pass with fixes / fail) and numbered
findings with file:line, each with the exact proposed wording.
