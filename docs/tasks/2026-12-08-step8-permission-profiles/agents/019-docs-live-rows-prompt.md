# D019: W-docs APPLY, live results only (documentation-only change after candidate C1)

Mode: APPLY. Read evidence/009-live-results.md in the task directory (live results, both platforms). Edit only
docs/WORKFLOW_PLATFORM_ROADMAP.md, and README.md, AGENTS.md and CLAUDE.md only if their step 8 sentence must change to
stay true. No other file.

1. Step 8 checklist row 8 (Windows) and row 9 (WSL2): set the status to `delivered (live-checked)` and replace the
   "Fixture / live" cell with a short live statement: Claude Code 2.1.337 (Windows) / 2.1.339 (WSL2), `claude -p` with
   the tool restricted, candidate release f193792a3f47; with the profile: routine git, push to a local remote, the
   configured check (Bash; PowerShell on Windows) and a runtime call ran; recursive delete and discard commands asked;
   ssh, force push, reset --hard, clean and npm publish were denied; without the profile the same routine commands
   asked; remove restored the settings byte for byte; owner's real Claude files unchanged. Link
   [evidence 009](tasks/2026-12-08-step8-permission-profiles/evidence/009-live-results.md). Mention in one clause that
   ask was observed as a `-p` refusal with a PermissionRequest hook entry (no interactive prompt).
2. Row 6 stays pending for live managed sources (managed was `absent` on both machines). Rows 10, 11, 12, 13 unchanged.
3. Progress paragraph and status line: replace "live Windows and WSL2 ... pending" wording with "live-checked on Windows
   11 and WSL2 (step 8 checklist rows 8 and 9)"; keep VS Code, managed sources, telemetry on one file and hosted CI as
   not delivered. Add one sentence: the `bash -c` limit case was observed live (a wrapped `git clean -f` ran).
4. README/AGENTS/CLAUDE: if they say live acceptance is pending, change to "live-checked in isolated runs on Windows and
   WSL2 (roadmap step 8 checklist)"; otherwise leave them.

Keep each change minimal. Report each edit in one line.
