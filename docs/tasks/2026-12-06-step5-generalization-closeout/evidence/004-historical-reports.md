# Historical report comparison (plan revision 3, M8)

Run by the coordinator on 2026-12-06 in two temporary clones of Kordrun at `1a044c8` (never in this checkout).
Environment: `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` both pointed at one new, empty temporary user store
(initialized with `openStore(..., {create:true})`, layout only), both `*_REQUIRE_OVERRIDES=1`, `OTEL_*` removed,
`KORDRUN_MACHINE_FILE` unset. For each task the clone was switched (no force, no clean) to the task's recorded branch
name at `1a044c8`, then `report docs/tasks/<task>` ran once with the old runtime (`tools/workflow/plugin-runtime.mjs`
at `1a044c8`) and once with the candidate artifact `0.2.0-dev.0.75aaf486201e`.

| Task | Old exit | Candidate exit | Result |
|---|---|---|---|
| 2026-12-05-config-aware-startup | 0 | 0 | identical stdout except the clone path; "existing task snapshot preserved unchanged" |
| 2026-12-05-config-aware-verification | 0 | 0 | same |
| 2026-12-05-config-loader | 0 | 0 | same |
| 2026-12-05-final-outcome-audit | 1 | 1 | identical refusal "Not a Kordrun bootstrap task." on both |
| 2026-12-06-configuration-aware-agent-profiles | 0 | 0 | same as the first row |
| 2026-12-05-follow-up-workflow, -kordrun-extraction, -single-paste-startup, -user-level-workflows | not run | not run | no `task.json` (pre-runtime records); the runtime `report` does not apply |

After all runs `git status --short` was empty in both clones (the committed `metrics/` snapshots, which carry the
`report_id`, are unchanged) and `diff -r` of the two `docs/tasks` trees found no difference. This is a live
read of committed history with an empty user store, so it shows report compatibility and snapshot preservation; it
does not re-observe historical token data.

The comparison is repeated on the final candidate if any packaged file changes (D-03 M5); see later evidence.

## Repeat on the final candidate (snapshot S4)

Repeated by the coordinator with candidate `0.2.0-dev.0.b1ef4a7a4c04` (S4, fingerprint 7a6c4659…) in the same
temporary clone and environment. For each of the five runtime tasks the candidate's stdout, after replacing each
clone's own path with `<clone>`, is byte-identical to the old runtime's stdout from the first run (exit codes 0, 0, 0,
1 "Not a Kordrun bootstrap task.", 0). `git status --short` in the clone is empty afterwards and `diff -r` against the
old clone's `docs/tasks` finds no difference.
