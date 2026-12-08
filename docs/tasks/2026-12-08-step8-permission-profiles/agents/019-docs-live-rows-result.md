# D019 result: docs-updater (W-docs, resume of a38bd01cb553969be), live rows

Outcome: completed. Edited only `docs/WORKFLOW_PLATFORM_ROADMAP.md` (4 places); ran no checks.

1. Status line: step 8 "live-checked on Windows 11 and WSL2 (step 8 checklist rows 8 and 9)"; not delivered: VS Code,
   live managed sources, telemetry on the same settings file, hosted CI.
2. Step 8 progress: live-checked on Windows 11 and WSL2 (rows 8, 9); the `bash -c` limit observed live (a wrapped
   `git clean -f` ran); the not-delivered list matches the status line, plus VS Code and telemetry capture with a
   custom settings location.
3. Row 8 (Windows), status `delivered (live-checked)`: "Live: Claude Code 2.1.337 on Windows 11, `claude -p` with the
   tool restricted (Bash, PowerShell), candidate release `f193792a3f47`. With the profile: routine git, a push to a
   local remote, the configured check (Bash and PowerShell) and a runtime call ran; recursive delete and discard
   commands asked; `ssh`, force push, `reset --hard`, `clean` and `npm publish` were denied. Without the profile the
   same routine commands asked. `remove` restored the settings byte for byte; the owner's real Claude files were
   unchanged. Ask was observed as a `-p` refusal with a PermissionRequest hook entry (no interactive prompt)
   ([evidence 009](...))".
4. Row 9 (WSL2), status `delivered (live-checked)`: same wording with Claude Code 2.1.339 on WSL2, Bash only, and the
   configured check without the PowerShell mention.

Unchanged: rows 6 (pending for live managed sources; evidence 009 shows managed `absent`), 10-13; README, AGENTS and
CLAUDE ("fixture-tested; live acceptance is recorded in the roadmap step 8 checklist" does not claim pending); the
F-03 row reference to rows 8 and 9.
