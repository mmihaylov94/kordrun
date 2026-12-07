# Isolation before and after (AC-20, AC-29)

Kind: CLI evidence (coordinator). Before: 2026-12-07T08:28:18Z (before any acceptance run). After: 2026-12-07T10:29:03Z
(after the last run, before cleanup). Hashes only; no file content is recorded.

| Item | Before | After | Result |
| --- | --- | --- | --- |
| Personal install `~/.claude/skills/kordrun` | 42 files, tree ce29e534…, version 0.2.0-dev.0.2c26b796b737 | same | unchanged |
| `~/.claude/settings.json` | b657e57f… | 7d8a38b7… | changed, outside the acceptance runs (see below) |
| VS Code user `settings.json` | 64d5151c… | same | unchanged |
| `~/.vscode/extensions/extensions.json` | 7857c1c9… | same | unchanged |
| Extension folders | includes `anthropic.claude-code-2.1.336` and `-2.1.337` | `-2.1.337` only | 2.1.336 folder removed (see below) |
| `anthropic.claude-code` registered version | 2.1.337 | 2.1.337 | unchanged |
| `~/.claude/projects` folders | 12 | 15 | +3 default-home acceptance folders (probe, accept-unconf, unconf2), as reported in advance; no configured-project (conf-a, conf-b, conf-pre) entry |
| Real Dayflow audit store | present | present; none of the 6 acceptance session IDs in names or content | unchanged for acceptance |
| Isolated user audit and collector homes under `<K>` | absent | never created | capture stayed project-local |
| Bare origins | accept-unconf main 7e3fccc, accept-conf trunk c7de08c | same | unchanged; nothing pushed |

`~/.claude/settings.json`: last written 2026-12-07T09:22:17Z, about 54 minutes after the before-baseline and 39 minutes
before the first live acceptance run (10:01:59Z). Neither this coordinator session nor its subagents made a tool call
in that minute, the repository's tests guard the real file, and the current file contains no acceptance path, Kordrun
entry or acceptance name. The cause was not determined; it is not attributed to the acceptance runs, and nothing was
restored or edited.

`anthropic.claude-code-2.1.336-win32-x64`: the shared extensions folder was last modified at 10:13:43Z, right after the
isolated VS Code instance first started (10:13Z). VS Code removes outdated versions of an installed extension at
startup; 2.1.336 was not registered in `extensions.json` (only 2.1.337 is). This is a side effect of starting a VS Code
instance that shares the extensions folder; the active extension and its registration are unchanged.

## Known writes of the default-home terminal runs (reported, not claimed isolated)

The terminal runs that used the signed-in default home (probe, S1 attempts, S1R, S2) wrote transcripts in three new
folders under `~/.claude/projects` (encoded probe, accept-unconf and unconf2 paths), as announced in the plan (AC-20,
M3). They were left in place for the owner; nothing in the personal home was deleted. `~/.claude.json` may also have
been updated by those runs; it was not measured before or after.

## Cleanup (AC-29), after the after-snapshot

- Process check: no process with the isolated VS Code `--user-data-dir` was running (count 0 after the owner closed the
  window). The only process whose command line referred to the run root was the owner's Notepad++ with
  `vscode-prompt.md` open; it was left alone.
- `CLAUDE_CONFIG_DIR=<K>/claude-home claude auth logout`: "Successfully logged out from your Anthropic account." (exit 0);
  no `.credentials.json` remained in the temporary home.
- Run root deletion behind a guard: the resolved path had to equal the expected run root exactly, seven marker entries
  had to exist (`baseline-before.json`, `baseline-after.json`, `candidate`, `claude-home`, `projects`, `remotes`,
  `session-settings.json`) and the temporary home had to be signed out. A first attempt with a mis-quoted path was
  refused by the guard (path did not resolve; nothing deleted); the second attempt deleted the run root and confirmed it
  no longer exists.
- Path length: the planned check that every path under `<K>/claude-home/projects/` stays under 200 characters was not
  recorded before the runs. The run root was shortened beforehand for that reason, and no run reported a path-length
  error.
- Post-cleanup snapshot (2026-12-07T10:38:50Z): personal install tree, `~/.claude/settings.json`, VS Code user settings,
  `extensions.json`, extension folder list and the `~/.claude/projects` count (15) are identical to the after-snapshot;
  the real store is present. The bare origins were deleted with the run root, so their refs are taken from the
  after-snapshot.
