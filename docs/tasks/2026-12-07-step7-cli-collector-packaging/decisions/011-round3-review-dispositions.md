# Decision 011: dispositions of the round 3 review (D039, S4)

The targeted review of S4 (commit a20d5ff, agents/039-reviewer-s4-result.md) found no blocker or major defect. Round 3
was the user-authorized extra round; product and test code stay as frozen in S4 unless a check or acceptance fails.

| Finding | Disposition | Owner | Action |
| --- | --- | --- | --- |
| M1: a store resolution or layout problem blocks `recover` and `remove` of a plugin-only installation that has a pending record | Accepted as a known limit | Coordinator, docs | Safe (exit 1, nothing changes, the message names the variables) and consistent with decision 010 point 4. Documented in the post-acceptance documentation update and listed in the outcome report. Skipping the store check for a pending `remove` is a follow-up. |
| M2a: plugin-only `init` refusing an incompatible store is not tested | Covered by a manual check | Coordinator | Run the installed S4 T4 CLI's `init --no-collector` against a layout 1 store in an isolated sandbox during acceptance, and record it as a manual tarball check. |
| M2b: no test of the pending-record path for plugin-only `recover` and `remove` | Open, reported | Coordinator | Listed with M1. |
| M3: docs say "every command that changes the installation" for `marker-not-file`; the plugin-only paragraphs omit `recover` and `remove` with a pending record | Accepted, docs only | Docs | Name the commands that check (init, update, rollback, recover, check, and remove or other commands only when they recover a pending record first). |
| N1: docs omit `DAYFLOW_AUDIT_HOME` from the resolution order | Accepted, docs only | Docs | Add it. |
| H1: the acceptance harness can pass AC-11 and AC-19 on the package copy of the runtime | Checked from the evidence | Coordinator | The acceptance results record `runtime`; AC-11 and AC-19 count only when it is `installed plugin`. The coordinator checks this in each run's results and records it. |
| N2: `--data-dir` on `check` or `init --no-collector` can name a store the runtime will not use | Accepted as designed | | Decision 010 points 1 and 5. Mentioned in the docs paragraph. |
| N3: two bounded waits in the harness do not record attempts | No change | | Visible and throw on timeout. |

The documentation changes (M1, M3, N1, N2) go into the post-acceptance documentation update together with the roadmap
statuses. That update changes only documentation. It is compared with the accepted tarball by a manifest diff and
reviewed before delivery.
