# C4 live Claude sessions on the final candidate (supersedes evidence/013 and 010)

Run by the coordinator on 2026-12-06 per D-04 and D-09 with candidate `0.2.0-dev.0.ac2060326fb4` (digest
`ac2060326fb4…`, built from snapshot S5 `bb2fde9d…`; the final content changes only unpackaged docs after S5, so this is
the final candidate) against the Dayflow PR head `5d4c7a2`. Compared with the S4 candidate of evidence/012 and 013, only
`skills/{task,bug,follow-up}/SKILL.md`, `docs/WORKFLOW.md`, the version in `.claude-plugin/plugin.json` and
`kordrun-install.json` differ; the file list is the same and no runtime file changed. Setup and isolation as in
evidence/013: a fresh `--no-local` clone under the run root `<T>`, the installed `kordrun@skills-dir` disabled,
`--plugin-dir` pointing at the candidate, telemetry off, `OTEL_*` removed, both audit homes `<T>/audit` (layout created
first), both guards on, a failing pre-push hook, and the Agent/Task, push, gh and web tools refused. Coordinator model:
`sonnet`.

| Step | Session | Result |
|---|---|---|
| Probe (haiku) | fd8d86f1-e6d1-4057-8e99-f1dde054fc35 | `init.plugins` lists exactly one `kordrun`, `kordrun@inline` `0.2.0-dev.0.ac2060326fb4`; one SessionStart hook; tool env `{"telemetry":"0","otel_nonempty":0,"audit_same":true,"guards":["1","1"]}`; USD 0.0048 |
| Proof before | – | `ls-remote` for `feat/*c4*` and `feat/*live*`: 0 lines; `gh pr list`: `[]` |
| Session 1: `/kordrun:task` probe | f0826ba2-50ad-46ab-9690-581f3d89fcb6 | Exit 0, 19 turns, USD 0.420, one SessionStart hook. The configured base `origin/main` was refused ("the selected base/branch removes kordrun.config.json"; Dayflow `main` has no config before the merge), and the session reran `start` with `--base feat/2026-12-06-kordrun-config`. Task `docs/tasks/2026-12-06-c4-live-probe`; no blocked roles. Bind: "registered; arrival not proven". `runtime override` exit 0: O001 `/task/delivery_mode` = `local-commit`, quote from `prompts/001.md`, records 2 and 3, `set_aside_evidence: null`, `stale_lock: null`. `dispatch-profile` planner/W-live: `dispatch`, `{"model":"opus","effort":"high"}`, 30 turns from the definition |
| Session 2: `/kordrun:follow-up <task>` | 9de2f9d5-6f97-4529-ae7e-c57691487603 | Exit 0, 5 turns, USD 0.193, one SessionStart hook. Resume: unchanged since record 3, O001 applied, nothing superseded, "committed locally; CI not run; not ready". Bind succeeded. `dispatch-profile` matched session 1 (config record 3) |
| Capture | – | Two bindings in the clone's `.kordrun/agent-audit`; the temporary user store holds one project and both sessions. Session 1 has one event (`SessionEnd`). Session 2 has none: its debug log shows Claude Code cancelled the `SessionEnd` plugin hook when the `-p` process exited, before it wrote (session 1's hook wrote its event before the same cancellation). This is Claude Code's exit timing, not a runtime change (runtime files identical to S4, where both sessions had one event). No lock file remains under the clone's `.git/kordrun` |
| Proof after | – | `ls-remote`: 0 lines; `gh pr list`: `[]` |
| Isolation | – | None of the three session IDs appears in the real user store, the Kordrun default location or the main Dayflow checkout's `.dayflow` |

These are live Claude observations of the relocated final plugin artifact: skill loading, startup, recording a
user-instruction override, the profile check, and a new-session resume that re-applies the override, with capture of
bound sessions. Agent delegation was refused by the session tool settings, so an actual agent dispatch is not observed.
Session 2 did not write the follow-up audit files because the prompt forbade project edits; the throwaway audit was
not committed.
