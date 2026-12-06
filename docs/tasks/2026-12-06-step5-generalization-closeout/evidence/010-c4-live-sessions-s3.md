# C4 live Claude sessions on snapshot S3 (superseded by the final-candidate run if packaged files change)

Run by the coordinator on 2026-12-06 per D-04, Claude Code 2.1.337, candidate `0.2.0-dev.0.427b7f520673` (snapshot S3,
fingerprint 0b6ff654…), Dayflow PR head `5d4c7a2` in a fresh `--no-local` clone under the run root `<T>`, with the same
isolation as evidence/005 (session settings file, installed `kordrun@skills-dir` disabled, `--plugin-dir`, telemetry
off, `OTEL_*` removed, both audit homes to `<T>/audit`, both guards, failing pre-push hook, Agent/Task/push/gh/web tools
refused). Coordinator model `sonnet` (D-04).

| Step | Session | Result |
|---|---|---|
| Probe (haiku) | b184afb5-399d-41de-a174-2af85258a31f | one `kordrun` loaded (`kordrun@inline`, candidate path, version `427b7f520673`); installed copy "Not loaded"; one SessionStart hook; tool env `{"telemetry":"0","otel_nonempty":0,"audit_same":true,"guards":["1","1"]}`; 0 telemetry exporters; USD 0.0053 |
| Proof before | – | `git ls-remote origin` for `feat/*c4*`/`feat/*live*`: 0 lines; `gh pr list` for `head:feat/2026-12-06-c4`: none |
| Session 1: `/kordrun:task` probe | d8b9687f-5203-4cb0-a258-4e65e6ff174b | exit 0, 18 turns, USD 0.369. One SessionStart hook. Started `docs/tasks/2026-12-06-c4-live-probe` on `feat/2026-12-06-c4-live-probe` with configuration recorded and no blocked roles (the first start with the configured base `origin/main` was refused because the config is not on Dayflow `main` before the merge; rerun with `--base HEAD`). `runtime override` exit 0: O001 `/task/delivery_mode` = `local-commit`, quote checked against `prompts/001.md`, records 2 and 3, `blocked_roles: []`, warning naming both audit variables (labels only). `dispatch-profile` planner/W-live: `dispatch`, parameters `{"model":"opus","effort":"high"}`, configured = effective = installed (opus/high/30), `max_turns` via definition. `bind` refused: "The user audit store has no layout.json." because the run root held an empty audit folder (setup issue; the known limit in decisions.md D-06). The session recorded a `blocked` outcome in the throwaway task. |
| Store layout | – | the coordinator created the temporary store layout with the candidate's `openStore(..., {create:true})`, as an installed collector store has |
| Session 2: `/kordrun:follow-up docs/tasks/2026-12-06-c4-live-probe` | ec357d68-ac8a-4962-88b2-d8737c418c9c | exit 0, 8 turns, USD 0.223. One SessionStart hook. `resume` exit 0: "unchanged since record 3", overrides applied 1 (O001 local-commit), superseded 0, no blocked roles. `bind` succeeded. `dispatch-profile` planner/W-live identical to session 1 (config record 3). Follow-up audit files (F001) were not written because the probe prompt forbade edits. |
| Capture | – | binding in the clone's canonical `.kordrun/agent-audit` (the clone has no legacy `.dayflow/agent-audit`); the temporary user store holds one project, one session and one event for the bound session; nothing before `bind` (as documented) |
| Proof after | – | `ls-remote`: 0 lines; `gh pr list`: `[]` |
| Isolation | – | the three session IDs and the task ID have 0 hits in the real user store, the Kordrun default location and the main Dayflow checkout's `.dayflow` |

These are live Claude observations of the plugin skills loaded from a relocated artifact: startup, override recording,
profile check, and resume in a new session with the override re-applied. Delegation to agents was deliberately refused
by the session tools, so agent dispatch itself is not observed here.
