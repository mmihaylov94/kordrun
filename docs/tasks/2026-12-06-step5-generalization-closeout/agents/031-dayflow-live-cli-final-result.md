Actual result of D031 (W-dayflow live CLI rerun on S3), as returned in the completion notification (harness entities
`&lt;`/`&gt;` restored to `<`/`>`). Usage reported: 20 tool uses, 810363 ms (this run).

Coordinator note (not part of the result): this run used candidate 427b7f52 (snapshot S3). Repair round 3 (C6) changes
a packaged file, so the flow is repeated on the final candidate (D-03 M5).

---

The final live CLI flow passed end to end with no unexpected failures. It used P = `5d4c7a2` and candidate `427b7f52…` (0.2.0-dev.0.427b7f520673), and `report` ran once. Nothing was pushed, no PR exists, Claude was not run, and the real audit store, collector, services and ports were not touched.

**Setup:**
- **New run root:** `C:\Users\mmiha\AppData\Local\Temp\claude\s\316602489812\scratchpad\live-cli-final`.
- **Candidate copy:** byte-identical to the source; all 41 entries match its `kordrun-install.json`, with no unlisted files.
- **Clone:** made from a bundle of the PR branch, with `origin/main` = 5292be1 and the public URL for fetch and push. The failing pre-push hook is installed.
- **Environment:** both audit homes point to `<temp>/audit`, which I did not create. Both guards are on and `KORDRUN_MACHINE_FILE` is unset.

| Step | Exit | Expected? | Key output |
|---|---|---|---|
| a. baseline proof | 0/0 | yes | No `live-check` refs on origin; PR list `[]`. |
| b. prepare, start | 0/0 | yes | Branch `feat/2026-12-06-live-check`, configuration recorded. All seven roles get `dispatch` with the configured values (30/25/80/60/40/30/50 turns); none blocked. `task.json` records the artifact 427b7f52 and the full base P. |
| c. two overrides | 0/0 | yes | O001 local-commit and O002 extra `workflow-validate`, records 2–5. |
| d. resume (new process) | 0 | yes | "unchanged since record 5"; both overrides applied; delivery mode local-commit. |
| e. dispatch-profile, planner | 0 | yes | `dispatch`, opus/high, 30 turns from the definition; configured, effective and installed values agree. |
| f. context, select (PowerShell) | 0/0 | yes | Host tests and shared check (group `gradle`) plus `workflow-validate` as extra verification. |
| f. PowerShell lines 1–3 | 0/0/0 | yes | BUILD SUCCESSFUL in 7m 11s, 12 tasks executed, 74 suites, 1218 tests, 0 failures (now includes PR #20's tests). Shared check up to date. Validator valid. |
| f. select (POSIX); Git Bash lines 1–3 | 0; 0/0/0 | yes | BUILD SUCCESSFUL (mostly up to date) ×2; validator valid. |
| f. manifests, verify check | 0 | yes | Fingerprint `c56994dc…` unchanged before and after. `current`, verdict `passed`, `evidence_sha256` `35837b6f416f97e053a99cd21d1fd1cce3016ff35b99b8bdafad11d9cabcdfe9`. |
| g. commit, delivery-context | 0/0 | yes | Commit `d77e3e0`. Delivery mode local-commit, `argv {}`, note "committed locally; CI not run; not ready". |
| g. ci-readiness (`{}`, and a missing path) | 1/1 | yes | Blocked, `ci_state: not-run`, reason local-commit; the bundle is not read. |
| g. record `published` / `local-complete` | 1/0 | yes | Published is refused ("local-commit task: only local-complete delivery is allowed"); local-complete becomes record 6 with no open items. |
| h. report (once) | 0 | yes | Metrics written in the clone; 0 observed requests; `<temp>/audit` still absent. Second commit `8ab1105`. |
| i. proofs, push attempt | 0/0, push 1 | yes | "push blocked by live test"; still no refs and no PR. |

**Isolation proof:**
- **Hashes unchanged:** the Dayflow PR worktree's ref hash (`2f5c3950…`) and worktree-list hash (`c4381ec7…`) are the same before (19:25:21 UTC) and after (19:36:46 UTC).
- **No new reflog entries:** the newest entry in the shared repository is my amend at 18:52:18 UTC, before the baseline. The worktree is still at P with a clean tree.
- **No audit data written:** `<temp>/audit` was never created, and no `.kordrun/agent-audit` exists in the clone.
- **Nothing pushed.**

**Unexpected:** nothing failed. One new warning appears on every command that reads the configuration: "KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME are both set to the same path; using KORDRUN_AUDIT_HOME." That is the documented rule for equal values, triggered because the isolation setup sets both.

**Method notes:**
- Gradle ran once per shell path, one line at a time, in the foreground and in order.
- I have no PowerShell tool, so PowerShell lines ran exactly as printed through `powershell.exe -NoProfile -NonInteractive -Command` (Windows PowerShell 5.1). POSIX lines ran exactly as printed through `bash -c` in Git Bash.
- The POSIX Gradle run found the tasks up to date because the content was the same. The evidence file covers the PowerShell run, which executed the tests.

The run root is left in place. The evidence notes that it supersedes evidence 003.

Evidence file: `c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/009-dayflow-live-cli-final.md`
