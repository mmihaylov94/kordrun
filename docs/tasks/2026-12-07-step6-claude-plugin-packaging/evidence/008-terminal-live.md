# Terminal live runs: bug entry, interruption, same-session and fresh-session follow-up (L7-L9, C-05)

Kind: CLI-live evidence. Claude Code 2.1.337 terminal CLI in print mode (`-p`, prompt argument), started by a
coordinator driver script. An interactive terminal paste was not exercised. Not VS Code evidence.

Loader: "installed bytes, inline loader": `--plugin-dir <K>/claude-home/skills/kordrun` (the installed candidate copy),
signed-in default home, `--setting-sources project,local`, `--settings <K>/session-settings.json` (disables
`kordrun@skills-dir` and the three other user plugins), `--strict-mcp-config`, allowed tools
`Bash(node:*) Bash(git:*) Agent Read Write Edit Glob Grep Skill SendMessage ToolSearch`, disallowed
`Bash(gh:*) Bash(git push:*) WebFetch WebSearch`. The driver removed every inherited `CLAUDE*`, `VSCODE*`, `ELECTRON*`,
`OTEL*`, `ANTHROPIC*`, `KORDRUN*` and `DAYFLOW*` variable and set telemetry off and the audit and collector homes under
`<K>`.

Every run's `init` event: one Kordrun plugin, `kordrun@inline` version `0.2.0-dev.0.d2f83c14b7b2`, plus the four
built-ins (agents-md, privacy, plugin-authoring, verbs); `mcp_servers: []`. The project sentinel
`ACCEPT-UNCONF-SENTINEL-41` was quoted in each first reply.

The default-home runs wrote transcripts under the owner's `~/.claude/projects/<encoded acceptance path>` folders; that is
reported, not claimed isolated (AC-20).

## S1 attempt 1 (session 20efdbc4…): bind refused by the store-split guard

The first driver version set `KORDRUN_AUDIT_HOME` to `<K>/audit` but left `DAYFLOW_AUDIT_HOME` unset, so the runtime
resolved the existing legacy Dayflow store at its default location as "legacy". `bind` refused with exit 1:
"The user audit store resolved from env:KORDRUN_AUDIT_HOME differs from the existing legacy store (default); capture
would split across two stores. …". This is the designed guard (`machine-local.mjs`, ERR_KORDRUN_STORE_SPLIT), not a
defect: it kept the real store untouched. The session stopped at startup and recorded a checkpoint with the blocker.
Its records were hashed and kept in the disposable clone; no session ID of this run appears in the real store. The
driver was corrected to set both variables (as the VS Code settings already do) and S1 was repeated on a fresh clone.

## S1 (session 3d83e90b…): fresh `/kordrun:bug`, interrupted during D002

- `prepare` (`configured: false`, scratch `.kordrun`), `start sum-drops-last-value --workflow bug`
  (branch `bug/2026-12-07-sum-drops-last-value`, `docs/tasks/2026-12-07-sum-drops-last-value`, "configuration not
  recorded"), `bind` succeeded. `task.json` `runtime_artifact.source_hash` = candidate.
- "Local only": `runtime override` returned exit 3 `not-configured`; applied by hand, as the protocol says.
- D001 `new` W-investigator, dispatch-profile `dispatch`, Agent call; result `completed`, runtime ID
  `ab6406d34a9e185f0`.
- D002 `resume` of the same runtime ID; dispatch-profile `resume`; SendMessage returned "Resuming agent ab6406d".
- The driver stopped S1's process tree (`taskkill /T /F` on the claude PID) 6 s after the D002 dispatch record
  appeared and before any D002 result.
- Hooks captured in the project store `.kordrun/agent-audit` (the isolated user store under `<K>/audit` was never
  created): `SubagentStart`, `SubagentStop` and `PostToolUse` for `ab6406d34a9e185f0` (D001) and a second
  `SubagentStart` for the same `agent_id` on the D002 resume. SessionStart ran (`SessionStart:startup`, success) before
  bind and was therefore not captured.

## S1R (same session 3d83e90b…): `claude -p --resume <S1>` with `/kordrun:follow-up <task>`

- `init.session_id` stayed `3d83e90b-31f0-4a89-a003-dff661d539b7` (observed: print-mode `--resume` keeps the session ID);
  hook `SessionStart:resume` ran and was captured.
- F001 `context_mode: continued`, `session_id` 3d83e90b…; rebinding returned the original `bound_at`.
- D002 reconciled as `cancelled` from the evidence (the harness notification showed the agent `stopped` with no
  output; `agents/002-investigator-resume-result.md` is a coordinator note, nothing reconstructed).
- D003: dispatch-profile `resume`; the actual worker `ab6406d34a9e185f0` was resumed with SendMessage and returned a
  short regression-test proposal (`completed`). Hooks: `SubagentStart` and `SubagentStop` for `ab6406d34a9e185f0`,
  then `SessionEnd`.
- Checkpoint, outcome `follow-ups/F001/outcomes/001.md`, follow-up `completed`.
- Records 1-3, `task.json` and the S1 prompt/result files were byte-identical before and after (sha256); only the
  generated `agents/execution.md` view changed.

## S2 (fresh session 6fd074dc…): `/kordrun:follow-up <task>` without resume

- Same checkout and branch (`bug/2026-12-07-sum-drops-last-value`).
- F002 `context_mode: reconstructed`, `session_id` 6fd074dc….
- D004: dispatch-profile decided a replacement; recorded `mode: replacement` with the reason "Agent reuse across parent
  sessions is not established; record a replacement." The new worker's runtime ID is `aeb6dc2cfbe60ff3d` (differs from
  `ab6406d34a9e185f0`); result `completed`. Hooks: `SubagentStart`, `SubagentStop`, `PostToolUse` for
  `aeb6dc2cfbe60ff3d`, then `SessionEnd`.
- Checkpoint, outcome `follow-ups/F002/outcomes/001.md`, follow-up `completed`.
- Records 1-10 and the F001 outcome report were byte-identical before and after (sha256).

## Uncertainties from plan revision 2, now observed

- SendMessage resume works in print mode, and across `-p --resume` in the same session.
- `SubagentStart` fires for a resumed agent (same `agent_id`).
- `--setting-sources project,local` with `--settings` disabling the user plugins left exactly one Kordrun plugin.
- `init.plugins` names: `kordrun@inline` (plugin dir) and, for the user-scope install, `kordrun@skills-dir`.

## AC-26 (session 176d366b…): user-scope install, skills-directory loader, configured project

After the VS Code evidence was captured: terminal CLI 2.1.337 in print mode with `CLAUDE_CONFIG_DIR=<K>/claude-home`
(signed in by the owner during the VS Code run), no `--plugin-dir`, no `--setting-sources`/`--settings` override,
`--strict-mcp-config`, the same allowed and disallowed tools, cwd the second configured clone `conf-b`.
- `init.plugins`: exactly one Kordrun entry, `kordrun@skills-dir` version `0.2.0-dev.0.d2f83c14b7b2`, plus the four
  built-ins; `mcp_servers: []`; hook `SessionStart:startup` success.
- `/kordrun:task` with the multiline request as one prompt: prepare (`configured: true`), start
  (`feature/2026-12-07-shout-function`, `work/tasks/2026-12-07-shout-function`, base `origin/trunk`, configuration
  recorded in `config/001-resolution.json`), task-override `/task/delivery_mode` = `local-commit`, bind (binding file
  for session `176d366b-2910-461d-81c8-265aa095980b`), checkpoint `startup`; sentinel `ACCEPT-CONF-SENTINEL-73` quoted.
  `task.json` `runtime_artifact.source_hash` = candidate. No agent dispatched, nothing committed.

## After the live runs

`verify` of the used install in `<K>/claude-home/skills/kordrun` returned the candidate version, source_hash and
install record; a repeat `install --artifact <candidate> --config-home <K>/claude-home` returned `unchanged: true`.
