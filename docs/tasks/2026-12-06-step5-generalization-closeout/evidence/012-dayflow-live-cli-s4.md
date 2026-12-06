# 012 Dayflow live CLI flow on the final candidate (snapshot S4)

**Supersedes evidence/009-dayflow-live-cli-final.md**, which used candidate 427b7f52…. That file and the earlier
003 remain as historical records.

Worker W-dayflow (brief: agents/034-dayflow-live-cli-s4-prompt.md, a repeat of agents/031 and agents/019 with the S4
candidate and a lock check). Run 2026-12-06 from 19:52 to 20:01 UTC on Windows 11. These are live CLI results against real
Dayflow content and the real Gradle wrapper. No Claude session ran (no model calls), so nothing here is a live Claude
observation.
Paths are scrubbed: `<temp>` is a new run root under the session scratch directory, not shared with earlier runs.
`<home>` is the user home. No environment values or credentials are recorded.

## Inputs

| Item | Value |
|---|---|
| Candidate artifact | `dist/claude-plugin/b1ef4a7a4c04dcae17786908ed84d41b7bcf437166f201f3aaf5e7b8578da9ac/`, version `0.2.0-dev.0.b1ef4a7a4c04` (snapshot S4), `source_hash` b1ef4a7a4c04dcae17786908ed84d41b7bcf437166f201f3aaf5e7b8578da9ac |
| Relocated copy | `<temp>/candidate`: 42 files, byte-identical to the source directory file by file. All 41 `kordrun-install.json` entries match by SHA-256; nothing else is unlisted apart from the manifest itself |
| Dayflow commit P | 5d4c7a2d19c76b68ddfad341024f989d3f160500 (`feat/2026-12-06-kordrun-config`, parent 5292be1 = Dayflow `origin/main`) |
| Clone | `git bundle create <temp>/dayflow.bundle feat/2026-12-06-kordrun-config main` from the Dayflow PR worktree, then `git clone <temp>/dayflow.bundle <temp>/dayflow-cli` and checkout of the branch at P. `refs/remotes/origin/main` is 5292be1 as bundled; `origin/HEAD` points to `origin/main` |
| Clone settings | `origin` fetch and push set to `https://github.com/mmihaylov94/dayflow.git`. `core.hooksPath` is `<temp>/hooks`, holding a `pre-push` that prints "push blocked by live test" and exits 1 |
| Environment (names only) | `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME`, both `<temp>/audit` (**not** created beforehand); `KORDRUN_REQUIRE_OVERRIDES=1`; `DAYFLOW_REQUIRE_OVERRIDES=1`; `KORDRUN_MACHINE_FILE` unset. Applied to every runtime and Gradle command |
| Runtime | `node <temp>/candidate/tools/workflow/plugin-runtime.mjs`, cwd `<temp>/dayflow-cli` |

## Steps

| Step | Command (scrubbed) | Exit | Expected? | Key output |
|---|---|---|---|---|
| a | `git ls-remote origin` filtered for `refs/heads/feat/*live-check*`; `gh pr list --repo mmihaylov94/dayflow --head feat/2026-12-06-live-check --state all --json number` | 0 / 0 | yes | 0 matching refs; `[]` |
| b1 | `prepare` | 0 | yes | `configured: true`, `scratch_dir: ".dayflow"`, `store_dir: ".kordrun/agent-audit"` (never created; nothing was bound) |
| b2 | `start live-check --prompt-file .dayflow/prompt.md --workflow feature --base 5d4c7a2d19c76b68ddfad341024f989d3f160500` | 0 | yes | Branch `feat/2026-12-06-live-check`, `branchMode: new`, configuration `recorded` (record 1). Enforced: remote `origin`, default branch `main`, prefixes `feat/`/`bug/`, tasks root `docs/tasks`, scratch `.dayflow`. Windows argv `./gradlew.bat …` in `apps/mobile`. All seven roles `dispatch`: planner opus/high/30, plan-critic opus/xhigh/25, implementer opus/high/80, test-writer sonnet/high/60, code-reviewer opus/xhigh/40, docs-updater sonnet/medium/30, bug-investigator opus/xhigh/50. `blocked_roles: []`; `delivery_mode: pull-request`; 3 `unmigrated` notes. `task.json` records `runtime_artifact` 0.2.0-dev.0.b1ef4a7a4c04 / b1ef4a7a… and `launch_arguments.base` = full P. Warning: "KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME are both set to the same path; using KORDRUN_AUDIT_HOME." |
| c1 | `override <task> --input .dayflow/override-1.json` (`/task/delivery_mode` = `local-commit`, evidence `prompts/001.md`, exact quote) | 0 | yes | `ok: true`, `O001`, records 2-3, `config/002-resolution.json`, `supersedes: null`, `blocked_roles: []` |
| c2 | `override <task> --input .dayflow/override-2.json` (`/task/extra_verification` = `["workflow-validate"]`) | 0 | yes | `ok: true`, `O002`, records 4-5, `config/003-resolution.json`; both overrides applied |
| c3 | Lock check after the overrides: list files under the clone's `.git/kordrun/locks`; `git status --ignored --short` | – | yes | `.git/kordrun/locks` exists and holds **0 files**. `git status --ignored` shows no lock entry: only `?? docs/tasks/2026-12-06-live-check/` (the new task) and `!! .dayflow/` (this run's prompt and override input files in the ignored scratch directory). Re-checked after all steps: still 0 lock files |
| d | `resume <task> --workflow feature` (new process) | 0 | yes | `status: unchanged` ("unchanged since record 5"); both overrides applied; `delivery_mode: local-commit`; `blocked_roles: []` |
| e | `dispatch-profile <task> --role planner --worker W-live` | 0 | yes | `decision: dispatch`, `mode: new`, `kordrun:planner`, `agent_parameters {model: opus, effort: high}`, `max_turns` 30 via definition. Configured, effective and installed values are equal; config record 5; no warnings or diagnostics. No Agent call |
| f1 | `verify context <task>` | 0 | yes | 6 rules, 7 commands, 15 docs (5 always), manual `android-ui`, the 3 required CI names, `extra_verification: ["workflow-validate"]`, `single-sequential`, `windows`, `project_sha256` b9320620…a17ba |
| f2 | `verify select <task> --decisions .dayflow/decisions.json --shell powershell` | 0 | yes | `android-host-tests` and `android-shared-check` (shared-kotlin, group `gradle`) plus `workflow-validate` (extra verification); manual not-applicable; 3 run lines. Decisions are the same as in evidence 003/009 |
| f3 | `fingerprint --manifest` saved as task `evidence/001-before-manifest.json` | 0 | yes | c56994dc7a53bf4e64c8478828bc5a20a92d239ecbfe93525f337eca2748c4af |
| f2.1 | PowerShell line 1 run exactly as printed (`./gradlew.bat :composeApp:testAndroidHostTest` in `apps/mobile`) | 0 | yes | `BUILD SUCCESSFUL in 4m 33s`, `12 actionable tasks: 12 executed`; JUnit XML: 74 suites, 1218 tests, 0 failures, 0 errors, 0 skipped |
| f2.2 | PowerShell line 2 (`./gradlew.bat :composeApp:checkSharedSources`) | 0 | yes | `BUILD SUCCESSFUL in 4s`, `1 actionable task: 1 up-to-date` |
| f2.3 | PowerShell line 3 (`node tools/workflow/validate.mjs`) | 0 | yes | "Workflow definitions and required files are valid." |
| f4 | `verify select … --shell posix` | 0 | yes | The same 3 commands; lines take the form `cd -- '<temp>/dayflow-cli[/apps/mobile]' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' './gradlew.bat' …`; no warnings |
| f4.1 | POSIX line 1 run exactly as printed through Git Bash | 0 | yes | `BUILD SUCCESSFUL in 5s`, `12 actionable tasks: 1 executed, 11 up-to-date` (same content as f2.1) |
| f4.2 | POSIX line 2 | 0 | yes | `BUILD SUCCESSFUL in 4s`, `1 actionable task: 1 up-to-date` |
| f4.3 | POSIX line 3 | 0 | yes | "Workflow definitions and required files are valid." |
| f5 | `fingerprint --manifest` saved as `evidence/002-after-manifest.json` | 0 | yes | c56994dc…c4af (unchanged) |
| f6 | `verify check <task> --evidence <task>/evidence/003-verification.json` (PowerShell template, 3 results `passed`, manual not-applicable) | 0 | yes | `status: current`, `verdict: passed`, `evidence_sha256` c07641d782ae37f8a5ceb324c7ca42688ee19070acab936c11efe53d27779146; nothing pending |
| g0 | `git add -- docs/tasks/2026-12-06-live-check && git commit` in the clone | 0 | yes | local commit bd40a1b08352d9f69e0f5df64f1cfcb157e2b2d6 |
| g1 | `delivery-context <task>` | 0 | yes | `delivery_mode: local-commit`, `note: "committed locally; CI not run; not ready"`, `argv: {}`, `branch_matches: true`; fetch and push URLs match `mmihaylov94/dayflow`; `problems: []`, `warnings: []` |
| g2 | `ci-readiness <task> --input .dayflow/ci-bundle.json` (`{}`) | 1 | yes | `decision: blocked`, `ready: false`, `ci_state: not-run`, reason `delivery/local-commit` |
| g2b | same with a non-existent `--input` path (extra) | 1 | yes | Same blocked/local-commit result; the bundle is not read |
| g3 | `record <task> --input` a `published` delivery (well-formed fake PR URL, head = current SHA) | 1 | yes | stderr "local-commit task: only local-complete delivery is allowed"; nothing written (0 tree entries afterwards) |
| g4 | `record <task> --input` `{type: delivery, state: local-complete, open_items: [], evidence_path: evidence/003-verification.json}` | 0 | yes | record 6; "Local work complete; not published", "Recorded open items: none." |
| h | `report <task>` (run once; `<temp>/audit` absent) | 0 | yes | `metrics/agents.json`, `agents.csv` and `summary.md` written in the clone; "Observed API requests: 0" (no Claude session, no bind). `<temp>/audit` was still absent afterwards |
| g5 | second local commit (record 6, status, metrics) | 0 | yes | 4175c813042b3ff16dd019eed982a7188033785e |
| i1 | repeat (a) | 0 / 0 | yes | 0 matching refs; `[]` |
| i2 | `git push origin HEAD` (one attempt, only to prove the guard) | 1 | yes | "push blocked by live test"; "failed to push some refs" |
| i3 | repeat (a) | 0 / 0 | yes | 0 matching refs; `[]` |

## Isolation (j)

- The Dayflow PR worktree's `git for-each-ref` output hash was 2f5c3950350d8bca86a162a99c7e41e33217639645c49214ca47e9d057c1130b before (19:52:49 UTC) and after (20:01:19 UTC). The `git worktree list` output hash was c4381ec76e56a78640efe17d33870f24051cf1f54c7c602c1df5eaf993674790 before and after. Both are **equal**. The newest reflog entry in the shared repository is still the PR branch amend at 18:52:18 UTC, before the baseline. The worktree HEAD is P and its tree is clean.
- `<temp>/audit` was never created: no store, binding or report data went there. No session was bound, so no `.kordrun/agent-audit` exists in the clone. The real user audit store, collector, services and ports were not opened or used.
- `prepare` wrote only the clone's `.git/info/exclude` (`/.kordrun/`). After all steps, `.git/kordrun/locks` holds 0 files. `git status --ignored` lists only the ignored scratch directory `.dayflow/` and Gradle output (`apps/mobile/.gradle/`, `apps/mobile/build/`, `apps/mobile/composeApp/build/`).
- Nothing was pushed (i1-i3).

## Notes

- Gradle ran once per shell path, one line at a time, in the foreground and in order. PowerShell lines ran as the exact printed strings through `powershell.exe -NoProfile -NonInteractive -Command` (Windows PowerShell 5.1), launched from Git Bash with `MSYS_NO_PATHCONV=1`. POSIX lines ran as the exact printed strings through `bash -c` in Git Bash. The POSIX Gradle run found the tasks up to date (same content). The verification evidence covers the PowerShell run, which executed the tests.
- Every runtime command that resolves configuration warns that both audit-home variables are set to the same path. This is the documented equal-value rule, caused by the isolation setup.
- The run root is left in place for the coordinator.
