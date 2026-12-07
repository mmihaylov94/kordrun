# C4 live Claude sessions on candidate S4 (supersedes evidence/010)

Run by the coordinator on 2026-12-06 per D-04 with Claude Code 2.1.337, using candidate `0.2.0-dev.0.b1ef4a7a4c04`
(snapshot S4, fingerprint 7a6c4659…) and the Dayflow PR head `5d4c7a2`. Each run used a fresh `--no-local` clone under
the run root `<T>`, with the same isolation as evidence/005: a session settings file with the installed
`kordrun@skills-dir` disabled, `--plugin-dir` pointing at the candidate, telemetry off, `OTEL_*` removed, both audit
homes pointing at `<T>/audit`, both guards on, a failing pre-push hook, and the Agent/Task, push, gh and web tools
refused. The coordinator model was `sonnet` (D-04). Before session 1, the temporary user store was initialized with
its layout through the candidate's `openStore(..., {create:true})`, as an installed collector store would be.

| Step | Session | Result |
|---|---|---|
| Probe (haiku) | 3cd9e0c5-850d-4f3b-b32c-713efa212800 | `init.plugins` lists exactly one `kordrun`, `kordrun@inline` version `0.2.0-dev.0.b1ef4a7a4c04`; one SessionStart hook; tool env `{"telemetry":"0","otel_nonempty":0,"audit_same":true,"guards":["1","1"]}`; USD 0.0049 |
| Proof before | – | `git ls-remote origin` for `feat/*c4*` and `feat/*live*`: 0 lines; `gh pr list --search head:feat/2026-12-06-c4`: `[]` |
| Session 1: `/kordrun:task` probe | 751b3c0d-470b-44f2-894b-1981c5fedf8a | Exit 0, 18 turns, USD 0.367, one SessionStart hook. The task `docs/tasks/2026-12-06-c4-live-probe` started on `feat/2026-12-06-c4-live-probe` with configuration recorded and no blocked roles. The configured base `origin/main` was refused because Dayflow `main` has no config before the merge; the session reran with the PR branch as `--base`. Bind succeeded ("registered; arrival not proven"). `runtime override` exited 0: O001 `/task/delivery_mode` = `local-commit`, quote taken from `prompts/001.md`, records 2 and 3, `blocked_roles: []`, `set_aside_evidence: null`, `stale_lock: null`. `dispatch-profile` for planner/W-live returned `dispatch` with parameters `{"model":"opus","effort":"high"}`; configured = effective = installed (opus/high/30). |
| Session 2: `/kordrun:follow-up <task>` | 6412d241-c2a5-408e-b503-520540818105 | Exit 0, 7 turns, USD 0.178, one SessionStart hook. Resume exited 0 with "unchanged since record 3" and O001 applied, nothing superseded. Bind succeeded. `dispatch-profile` matched session 1 (config record 3). |
| Capture | – | Two bindings in the clone's canonical `.kordrun/agent-audit`. The temporary user store holds one project and two sessions, with one event each. No lock file remains under the clone's `.git/kordrun`. |
| Proof after | – | `ls-remote`: 0 lines; `gh pr list`: `[]` |
| Isolation | – | None of the three session IDs appears in the real user store, the Kordrun default location or the main Dayflow checkout's `.dayflow` |

These are live Claude observations of the relocated plugin artifact. They cover skill loading, startup, recording a
user-instruction override, the profile check, and a new-session resume that re-applies the override, with capture of
bound sessions. Agent delegation was deliberately refused by the session tool settings, so an actual agent dispatch is
not observed. The throwaway audit was not committed.
