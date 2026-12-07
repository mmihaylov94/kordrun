# 003 Dayflow live CLI flow with the exact Kordrun candidate

Worker W-dayflow (brief: agents/019-dayflow-live-cli-prompt.md). Run 2026-12-06, about 18:10-18:19 UTC,
on Windows 11. These are live CLI results against real Dayflow content and the real Gradle wrapper. No
Claude session ran (no model calls), so nothing here is a live Claude observation.
Paths are scrubbed: `<temp>` is the run root R, `<home>` is the user home. No environment values or
credentials are recorded.

## Inputs

| Item | Value |
|---|---|
| Candidate artifact | `dist/claude-plugin/75aaf486201e4716c9151f7963d9268a0073ea0d9db8ee3fbdf1fb6934a175a4/`, version `0.2.0-dev.0.75aaf486201e`, `source_hash` 75aaf486201e4716c9151f7963d9268a0073ea0d9db8ee3fbdf1fb6934a175a4 |
| Relocated copy | `<temp>/candidate`: 42 files on disk (41 in `kordrun-install.json` plus the manifest). The SHA-256 of every file equals the source directory's, and all 41 manifest hashes match |
| Dayflow commit P | 87b0818c7eb35b8c8c410df057fe509fe2ae13c4 (`feat/2026-12-06-kordrun-config`) |
| Clone | `git bundle create <temp>/dayflow.bundle feat/2026-12-06-kordrun-config main` from the Dayflow worktree, then `git clone <temp>/dayflow.bundle <temp>/dayflow-cli` and checkout of the branch at P |
| Clone settings | `origin` fetch and push set to `https://github.com/mmihaylov94/dayflow.git`. `core.hooksPath` is `<temp>/hooks`, holding a `pre-push` that prints "push blocked by live test" and exits 1 |
| Clone refs | `refs/remotes/origin/main` and local `main` set to 2885467 (P's base, from the bundle); `refs/remotes/origin/HEAD` points to `origin/main`, as in a normal clone |
| Environment (names only) | `KORDRUN_AUDIT_HOME`, `DAYFLOW_AUDIT_HOME` (both `<temp>/audit`), `KORDRUN_REQUIRE_OVERRIDES=1`, `DAYFLOW_REQUIRE_OVERRIDES=1`; `KORDRUN_MACHINE_FILE` unset. Applied to every runtime and Gradle command |
| Runtime | `node <temp>/candidate/tools/workflow/plugin-runtime.mjs`, cwd `<temp>/dayflow-cli` |

## Steps

| Step | Command (scrubbed) | Exit | Expected? | Key output |
|---|---|---|---|---|
| a | `git ls-remote origin` filtered `refs/heads/feat/*live-check*`; `gh pr list --repo mmihaylov94/dayflow --head feat/2026-12-06-live-check --state all --json number` | 0 / 0 | yes | 0 matching refs; `[]` |
| b1 | `prepare` | 0 | yes | `configured: true`, `scratch_dir: ".dayflow"`, `store_dir: ".kordrun/agent-audit"` (the fresh clone has no `.dayflow/agent-audit`, so the canonical store is selected; no store directory was created because nothing was bound) |
| b2 | `start live-check --prompt-file .dayflow/prompt.md --workflow feature --base 87b0818c7eb35b8c8c410df057fe509fe2ae13c4` | 0 | yes | branch `feat/2026-12-06-live-check`, `branchMode: new`, `configuration.status: recorded` (record 1, `config/001-resolution.json`), enforced remote `origin`, default `main`, prefixes `feat/`/`bug/`, tasks root `docs/tasks`, scratch `.dayflow`; Windows argv `./gradlew.bat …` with cwd `apps/mobile`; seven profiles all `decision: dispatch` with configured = installed (30/25/80/60/40/30/50 turns via definition); `blocked_roles: []`; `delivery_mode: pull-request`; 3 `unmigrated` notes (legacy store in place, collector names unchanged, pre-bind events of legacy sessions not captured). `task.json` records `runtime_artifact` version and source hash and `launch_arguments.base` = the full SHA |
| c1 | `override <task> --input .dayflow/override-1.json` (`/task/delivery_mode` = `local-commit`, evidence `prompts/001.md`, exact quote) | 0 | yes | `ok: true`, `override_id: O001`, records 2-3, `config/002-resolution.json`, `supersedes: null`, `blocked_roles: []` |
| c2 | `override <task> --input .dayflow/override-2.json` (`/task/extra_verification` = `["workflow-validate"]`) | 0 | yes | `ok: true`, `O002`, records 4-5, `config/003-resolution.json`; both overrides applied |
| d | `resume <task> --workflow feature` (new process) | 0 | yes | `configuration.status: unchanged` ("unchanged since record 5"); `overrides.applied` lists both; `guidance.delivery_mode: local-commit`; `blocked_roles: []` |
| e | `dispatch-profile <task> --role planner --worker W-live` | 0 | yes | `decision: dispatch`, `mode: new`, `agent_type: kordrun:planner`, `agent_parameters {model: opus, effort: high}`, `max_turns` 30 via definition (configured = effective = installed), `config_record.sequence: 5`, no warnings. No Agent call was made |
| f1 | `verify context <task>` | 0 | yes | 6 rules, 7 commands, 15 docs (5 always), `manual_acceptance: android-ui`, the 3 required CI names, `extra_verification: ["workflow-validate"]`, `runner: single-sequential`, `platform: windows`, `project_sha256` b9320620…a17ba |
| f2 | `verify select <task> --decisions .dayflow/decisions.json --shell powershell` | 0 | yes | Selected `android-host-tests`, `android-shared-check` (shared-kotlin, exclusive group `gradle`) and `workflow-validate` (`extra_verification: true`); manual `android-ui` not-applicable; 3 run lines |
| f2.1 | run line 1 exactly as printed via `powershell.exe -NoProfile -NonInteractive -Command <line>` (`./gradlew.bat :composeApp:testAndroidHostTest` in `apps/mobile`) | 0 | yes | `BUILD SUCCESSFUL in 2m 27s`, `12 actionable tasks: 12 executed`; JUnit XML: 63 suites, 958 tests, 0 failures, 0 errors, 0 skipped |
| f2.2 | line 2 (`./gradlew.bat :composeApp:checkSharedSources`) | 0 | yes | `BUILD SUCCESSFUL in 2s`, `1 actionable task: 1 up-to-date` (already run in f2.1) |
| f2.3 | line 3 (`node tools/workflow/validate.mjs`) | 0 | yes | "Workflow definitions and required files are valid." |
| f4 | `verify select … --shell posix` | 0 | yes | Same 3 commands. Lines use `cd -- '<temp>/dayflow-cli[/apps/mobile]' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' './gradlew.bat' …` |
| f4.1 | POSIX line 1 run exactly via Git Bash (`bash -c <line>`) | 0 | yes | `BUILD SUCCESSFUL in 3s`, `12 actionable tasks: 1 executed, 11 up-to-date` (same content as f2.1, so up to date) |
| f4.2 | POSIX line 2 | 0 | yes | `BUILD SUCCESSFUL in 2s`, `1 actionable task: 1 up-to-date` |
| f4.3 | POSIX line 3 | 0 | yes | "Workflow definitions and required files are valid." |
| f3/f5 | `fingerprint --manifest` before and after, saved as task `evidence/001-before-manifest.json` and `002-after-manifest.json` | 0 / 0 | yes | Both fingerprints 018265a19db067d25479920e2ab2576a81b7c197f91064ed9a750e3d13581bc2 (unchanged; build output is ignored) |
| f6 | `verify check <task> --evidence <task>/evidence/003-verification.json` (PowerShell template, 3 results `passed`, manual not-applicable) | 0 | yes | `status: current`, `verdict: passed`, `evidence_sha256` f5d72873bafe2b9cfebb91797e2491539da5660f8c9e05eed5bca63ab73b04df, no pending manual or review-only items |
| g0 | `git add -- docs/tasks/2026-12-06-live-check && git commit` in the clone | 0 | yes | local commit 962252cfebee1700ea2865be3676a0a88924b8bb |
| g1 | `delivery-context <task>` | 0 | yes | `delivery_mode: local-commit`, `note: "committed locally; CI not run; not ready"`, `argv: {}`, `branch_matches: true`, remote fetch and push URLs match `github.com/mmihaylov94/dayflow`, `problems: []` |
| g2 | `ci-readiness <task> --input .dayflow/ci-bundle.json` (`{}`) | 1 | yes | `decision: blocked`, `ready: false`, `ci_state: not-run`, reason `delivery/local-commit` "committed locally; CI not run; not ready" |
| g2b | same with a non-existent `--input` path (extra) | 1 | yes | Same blocked/local-commit result. The bundle is not read in local-commit mode |
| g3 | `record <task> --input` a `published` delivery (well-formed fake PR URL, head = current SHA) | 1 | yes | stderr: "local-commit task: only local-complete delivery is allowed"; no record written |
| g4 | `record <task> --input` `{type: delivery, state: local-complete, open_items: [], evidence_path: evidence/003-verification.json}` | 0 | yes | record 6; status "Local work complete; not published", "Recorded open items: none" |
| h1 | `report <task>` | 1 | no (setup) | stderr: "The user audit store has no layout.json." The run setup had pre-created `<temp>/audit` as an empty directory. The runtime treats an existing directory without `layout.json` as an invalid user store |
| h2 | `report <task>` after removing the empty `<temp>/audit` (it held 0 entries) | 0 | yes | `metrics/agents.json`, `agents.csv` and `summary.md` written in the clone; "Observed API requests: 0"; "No sessions are explicitly bound to this task" (no Claude session, no bind) |
| g5 | second local commit (record 6, status, metrics) | 0 | yes | 8911b32d32c88f5f0baa3e09b247151adc4636e7 |
| i1 | repeat (a) | 0 / 0 | yes | 0 matching refs; `[]` |
| i2 | `git push origin HEAD` (one attempt, only to prove the guard) | 1 | yes | "push blocked by live test"; "failed to push some refs". The pre-push hook ran before any ref was sent |
| i3 | `git ls-remote origin` filter and `gh pr list` again | 0 / 0 | yes | 0 matching refs; `[]` |

## Isolation (j)

- `<temp>/audit` received no data. It never became a store (h1/h2), and `<temp>/audit` does not exist after the run. No session was bound, so no `.kordrun/agent-audit` store was created in the clone. The real user audit store, collector, services and ports were not opened or used.
- `prepare` wrote only the clone's `.git/info/exclude` (`/.kordrun/`); `.dayflow/` is already ignored by Dayflow's `.gitignore`.
- The hashes of the Dayflow worktree's `git for-each-ref` and `git worktree list` output **changed** between baseline (about 18:10 UTC) and the end (about 18:18 UTC): 7aa04588… to 03883a91… and 9f0901d1… to dd495cdc…. Read-only `git log -g --all` in the worktree attributes every change to the separate main Dayflow checkout, which shares the object store: `main-worktree/HEAD` checkout of `main` (18:10:51 UTC), `main` fast-forward to 5292be1 (18:10:56 UTC), and a new branch `feat/2026-12-06-navigation-task-checklists` checked out there (18:13:27 UTC). The worktree's own branch `feat/2026-12-06-kordrun-config` stays at 87b0818 with a clean tree. This run created no ref and no worktree in the shared repository; `git bundle create` writes no refs. The hash comparison alone therefore cannot prove isolation while the other checkout is active. The reflog attribution is the evidence.
- Nothing was pushed (i1-i3).

## Notes

- Verification evidence covers the PowerShell route, which executed the tests. The POSIX route used identical content and its exit statuses are recorded above, but no second evidence file was filled for it.
- The runner had no dedicated PowerShell tool. Each PowerShell line ran as the exact printed string through `powershell.exe -NoProfile -NonInteractive -Command` (Windows PowerShell 5.1), launched from Git Bash with `MSYS_NO_PATHCONV=1`. Each POSIX line ran as the exact printed string through `bash -c`. Every line ran in the foreground, in order, one at a time.
- The run root `<temp>` is left in place for the coordinator.
