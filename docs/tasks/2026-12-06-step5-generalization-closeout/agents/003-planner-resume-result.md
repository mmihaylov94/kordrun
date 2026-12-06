Actual result of D003 (W-planner resume), as returned in the completion notification.
Usage reported: 40 tool uses, 363100 ms (cumulative for the agent).

---

I've written the draft plan below without writing any files. Two caveats before you use it:

- **Gaps in what I read:** I didn't open `ci-readiness.mjs`, `collector-windows.mjs`, `claude-settings.mjs`, `audit-store.mjs` (beyond its default-path lines), the skills, `USER_WORKFLOWS.md`, `AGENT_AUDIT.md`, `CI.md` or the package and pack tests. Everything that depends on those is marked **unverified**.
- **Dayflow details:** every Dayflow-specific detail is provisional until the survey (D002) reports back.

# Draft plan: step 5 generalization closeout (task 2026-12-06-step5-generalization-closeout)

## 1. Step 5 closeout checklist

WS = workstream (section 4). F = fixture test, L = live check.

| # | Open item (source) | Implementation | Acceptance check | F/L |
|---|---|---|---|---|
| 1 | Legacy start-task CLI (roadmap "Not delivered"; contract §13.2; CONFIG_LOADER:141) | WS-A: `start-task.mjs` resolves config through `project-context.mjs` (design a) | `tests/legacy-cli.test.mjs`: configured custom `tasks.root` (`work/tasks`), configured prefixes/remote/base, invalid config refused with nothing changed, unconfigured output and `task.json` byte-identical to today. `tools/workflow/workflow.test.mjs` passes unchanged (A-07) | F |
| 2 | Validator profiles (`validate.mjs:10-17`) | WS-A: profiles come from the loader's effective profiles | `tests/validator-profiles.test.mjs`: no config = today's map (shared defaults equal `validate.mjs:10-15`); project profiles honoured; invalid config fails with diagnostics; maxTurns above the configured cap fails. `npm run check` validator step still passes | F |
| 3 | User-instruction override persistence (contract §13.2 remainder; CONFIG_LOADER:143,146) | WS-A: new `runtime override` command, stored-only `task-override` record, re-resolution (design b) | `tests/override-runtime.test.mjs`: T-02/T-05/T-07/T-08/T-09/T-10/T-11 and L-01/L-02 through the runtime; evidence hash and quote; supersession; resume re-applies; edited evidence gives exit 3; `record --input` rejects the type | F |
| 4 | Local-only delivery never pushes or opens a PR (T-08, contract §4) | WS-A: `delivery.mjs`, `ci-readiness.mjs`, recorder | Fixture: in local-commit mode delivery-context has no push or `gh` argv; recorder refuses `published`/`ready`; ci-readiness returns "committed locally; CI not run; not ready". Static check: no `child_process` in the new code | F |
| 5 | Lower concurrency caps enforced | WS-A: recorder refuses a dispatch that would exceed the effective caps (configured tasks only) | `override-runtime` tests: a 3rd active agent and a 2nd implementer are refused under the overrides | F |
| 6 | Additive verification | Already consumed at `verification.mjs:180`; WS-A feeds it the persisted override | `verification.test.mjs`: new case with a persisted `extra_verification` override | F |
| 7 | PR #9 profile behaviour preserved; T-07/A-04 `requested_*` | No change to `dispatch-profile.mjs` expected; overrides arrive through `effective` | Existing `dispatch-profile`/`profile-record`/`profile-report` tests unchanged. New: alias override sent with `configured_*` unchanged; lower `max_turns` blocks; full-ID override not in the definition blocks; `observed_*` null when unknown | F (observed values L, partial) |
| 8 | CI workflow inventory gap ("YAML-based workflow discovery") | WS-A: new `ci-inventory.mjs` plus ci-readiness integration (design c) | `tests/ci-inventory.test.mjs` (scanner subset, undeterminable cases, mismatches give exit 2, missing evidence stays unverified); live ci-readiness on both final PR heads | F + L |
| 9 | Machine-local file, precedence, A-03, AT-09, M-01..M-04 incl. old names | WS-B: new `machine-local.mjs`; loader `ENVS` (`config-loader.mjs:27,80-84,855`) (design d) | `tests/machine-local.test.mjs` plus updated loader M/A-03 tests: flag > env > file > default; `KORDRUN_*`/`DAYFLOW_*` conflict; relative and `~` refused; canary absent from evidence, stdout and diagnostics; A-03 labels in `config-resolution` | F |
| 10 | Wire machine-local into the real consumers | WS-B: `agent-audit.mjs:328-339`, `audit-report.mjs:989-992`, `collector.mjs:571-577,856-908`; WS-A: `project-context.loadProject`, `start-task.launchSpec` | `tests/rename-compat.test.mjs`: each consumer resolves the same directory from the same inputs | F |
| 11 | Kordrun rename (contract §13.5) | WS-B (design e) | `rename-compat`: canonical names emitted; legacy names, entry points and stores still read; one store selected (no split); install refuses while a legacy service exists; no spawn on any resolution path | F |
| 12 | Upgrade keeps historical audits | WS-B | Fixture copy of a legacy user store and `.dayflow/agent-audit` gives identical report totals and IDs after the upgrade. Live, read-only: `runtime report` over existing Kordrun `docs/tasks/*` gives unchanged `report_id` | F + L |
| 13 | V-07 / AT-03 | Test writer (T) | `tests/dayflow-equality.test.mjs`: the resolved Dayflow example equals the legacy constants one by one (`start-task.mjs:39`, `validate.mjs:10-15`, CI names, caps, prefixes, root, scratch) | F |
| 14 | E-01..E-10 against the real checkout | WS-D | Opt-in `tests/dayflow-live.test.mjs`, skipped unless `KORDRUN_DAYFLOW_CHECKOUT` is set, runs against the Dayflow worktree; result recorded as live evidence | L |
| 15 | AT-06 remainder (later instructions only narrow) | WS-A | `override-runtime` L-01/L-02 | F |
| 16 | AT-15 (one consumer at a time, before = after) | WS-A | Before/after equality in the `legacy-cli` and `validator-profiles` tests | F |
| 17 | C-15 with the real `./gradlew.bat` | WS-D | `verify select --shell powershell` and `--shell posix` lines run in PowerShell and Git Bash in the Dayflow worktree; exit status recorded | L (Windows) |
| 18 | C-12 serialization | Already listed by `verify select`; enforcement by the one-runner rule | Mark as "documented, agent-run" unless review asks for enforcement (**unverified** whether `verify check` already enforces order) | F |
| 19 | Active Dayflow `kordrun.config.json` (contract §13.3) | WS-D (design g) | Dayflow PR; configured startup, resume, verify, delivery-context and report with the candidate artifact | L |
| 20 | Relocated plugin artifact | Integration | `npm run pack:local`; extract to a temp dir; run the runtime from there in a fixture repo and in the Dayflow worktree; existing package test | F + L |
| 21 | Unconfigured compatibility | All | `plugin.test.mjs` (RT-21) and `workflow.test.mjs` unchanged | F |
| 22 | Hosted CI | Delivery | Kordrun: Linux and Windows tooling checks on the final head. Dayflow: Android checks plus Workflow tooling (Linux/Windows) | L |
| 23 | Docs and validation coverage | docs-updater | Roadmap step 5 checklist; contract §§4, 5, 11(e, k), 13, 15; CONFIG_LOADER; VALIDATION_CASES §§7, 18; USER_WORKFLOWS; AGENT_AUDIT; README; AGENTS.md and CLAUDE.md together | review |

## 2. Goal and exclusions

**Goal.** One Kordrun PR and one linked Dayflow PR that together close every step 5 item above. Each item ends either with a passing check or with an exact remaining gate agreed with you.

**Excluded:**
- Packaging, version and rollback (steps 6–7; F-05).
- Permission profiles and settings management (step 8; F-03).
- Background service install, upgrade, restart and Linux service (step 9; F-02, F-04). The live Dayflow collector is never replaced, restarted or duplicated.
- Second-project pilot and removing Dayflow's duplicated tools (step 10).
- PostgreSQL, sync, reports and vectors (steps 11–17).
- npm publication (`private: true` stays).
- Changing installed agent definitions from configuration.

## 3. Design per workstream

### (a) Legacy start-task CLI and validator profiles
- **start-task, configured repo** (committed, valid `kordrun.config.json`): delegate to the runtime's `startPortable`, so there is one implementation. This gives a target worktree check, `config-resolution`, `launch_arguments` and `task.json` written last.
  - Launch uses `/kordrun:task|bug <taskPath>` and the machine-local Claude executable.
  - `requiredEntrypoints = []`: the plugin supplies the workflow, as at `plugin-runtime.mjs:161`.
  - `--no-launch` behaves as today. See Q5.
- **start-task, unconfigured:** today's code path unchanged, including `/dayflow-task` (`start-task.mjs:34`) and the dayflow entry-point check (`:145-151`).
- **Invalid or uncommitted config:** loader diagnostics, exit 1, nothing switched or written. No bootstrap fallback.
- **Custom `tasks.root`:** comes in through `policy.tasksRoot` (`start-task.mjs:73` already supports it).
- **validate.mjs:** `validate(root, { definitionsRoot, profiles, prefix })`.
  - The CLI computes `profiles` from `loadConfig` when the repository root has a config, otherwise from `config-defaults.v1.json`.
  - `prefix` stays `dayflow-` for the `templates/dayflow` source.
  - Adds a check that frontmatter `maxTurns` is ≤ the configured `max_turns`.
  - Hook and settings checks (`:59-78`) unchanged.

### (b) User-instruction override persistence
- **Command:** `runtime override <task-dir> --input <file>`. Input: `{pointer, value, evidence_path, quote}`. The source is always `user-instruction`; launch arguments come only from `task.json`.
- **Steps:**
  1. Run `taskConfiguration`. Anything other than `current` is a precondition (exit 3).
  2. Dry-run the loader with the launch overrides, the persisted overrides and the new one.
  3. Check that `quote` occurs verbatim in `evidence_path`. The evidence must be inside the task directory and not a managed file, as the loader already requires.
  4. On failure, print diagnostics and write nothing (exit 1, or 2 for bad input).
  5. On success, append an immutable record `{type:'task-override', override_id:'O001', pointer, value, source:'user-instruction', evidence_path, quote_sha256, supersedes:'O00n'|null}`. The record's `evidence` field hashes the instruction file.
  6. Append a `config-resolution` with phase `override` and `changed_sources:['task-overrides']`. This extends `task-record.mjs:15,153`.
- **Who writes:** `normalize` accepts `task-override` only in stored mode, so `record --input` rejects it, like `config-resolution` (`:148`). The coordinator never writes resolutions.
- **Application:** a new helper `taskOverrides(root, taskPath, task)` returns the launch overrides followed by the persisted overrides in record order. It replaces the launch-only calls at `plugin-runtime.mjs:249` and `:415`.
  - At start there are no user overrides yet. The start summary tells the coordinator to record explicit instructions from `prompts/001.md` with `runtime override`.
  - `changedSources` (`project-context.mjs:291`) also reports `task-overrides` when the applied or superseded override sets differ.
  - A changed evidence-file hash is the precondition `override-evidence-changed`.
- **Fixed identity:** the loader already refuses `/task/branch|base|workflow` from a user instruction (`config-loader.mjs:1008`), and the `task.json` immutability check stays.
- **Supersession:** loader chronological rule; `superseded_overrides` in the resolution evidence; `supersedes` on the record.
- **How consumers pick it up:**
  - `dispatch-profile`: no code change. It reads the latest record's effective profiles; `configured_*` stays pre-override.
  - `verify`: `effective.task.extra_verification`.
  - `delivery-context`: when `delivery_mode` is `local-commit`, output `delivery_mode:'local-commit'` and `argv:{}` with no push or `gh`, plus the note "committed locally; CI not run; not ready".
  - `ci-readiness`: in local-commit mode returns `not-ready` (`local-commit`) whatever the bundle.
  - Recorder: refuses `delivery` states `published`/`ready` for a local-commit task, and refuses dispatches beyond the effective `concurrency` (configured tasks only, counted from `workerState`).
- Required checks and manual gates cannot be touched; the loader forbids those pointers (T-06, T-10).

### (c) CI workflow inventory
- **Source:** `git ls-tree <intended_head> .github/workflows/` (top level) and `git show <sha>:<path>`. No YAML dependency.
- **Scanner subset in `ci-inventory.mjs`:**
  - top-level `name:` (plain or single/double-quoted scalar);
  - `on:` as a scalar, a list or a block map of trigger keys, plus literal `branches:` lists under `push`/`pull_request`;
  - `jobs:` keys with a literal `name:`, and whether `strategy`, `matrix`, `if:` or `uses:` are present.
- **Anything outside the subset makes that fact `undeterminable` with a reason.** That covers anchors and aliases, flow maps, multiple documents, `${{ }}` in names, matrices, `paths` filters, `if:`, reusable workflows, tabs and odd indentation.
- **Facts:** applicability is derived only when the trigger list and branch filters fully decide the PR to the default branch. Expected check names are derived only for literal, non-matrix job names.
- **Bundle:** the coordinator supplies `decisions` only for undeterminable facts: `{file, fact, applicable?, expected_checks?, reason}`. They are echoed in the output and evidence.
  - A decision for a determinable fact, or a derived fact that contradicts the coordinator's inventory, is invalid input (exit 2).
  - A missing decision, an unreadable blob or a parse doubt is `unverified`.
- **Integration:** this replaces the "coordinator supplies inventory" rule (contract §15:333). The existing dispositions and exclusions are unchanged.

### (d) Machine-local resolution
- **File:**
  - Windows: `%APPDATA%\Kordrun\machine.json`
  - Linux: `$XDG_CONFIG_HOME/kordrun/machine.json` (default `~/.config/kordrun/machine.json`)
  - Location override for tests: `KORDRUN_MACHINE_FILE`, which must be absolute.
- **Format:** strict JSON through `config-json.mjs` (duplicates, BOM): `{"schema_version":1,"audit_data_dir"?,"collector_install_dir"?,"claude_executable"?}`.
  - Unknown keys and null are errors, and values must be absolute native paths with no `~`.
  - Keys map to `/machine/*`.
  - A file inside the repository root is refused. An absent file is fine.
- **Precedence:** flag (`--data-dir`, `--install-dir`), then environment, then file, then default.
  - Environment: `KORDRUN_AUDIT_HOME` with `DAYFLOW_AUDIT_HOME` as fallback; `KORDRUN_COLLECTOR_HOME` with `DAYFLOW_COLLECTOR_HOME`; new `KORDRUN_CLAUDE_EXECUTABLE`; test guard `KORDRUN_REQUIRE_OVERRIDES` with `DAYFLOW_REQUIRE_OVERRIDES`.
  - Both set and equal by path key: the `KORDRUN` label is used, with a warning naming both variables.
  - Both set and different: error `machine.env-conflict` naming both variables and no values (Q3).
- **Module:** `machine-local.mjs` is pure and imports no loader, so the hook path stays light (`plugin-runtime.mjs:16-18`). It returns `{values, sources, diagnostics, warnings}`.
  - Callers: `agent-audit.userStoreDir`, `audit-report` user store, the `collector.mjs` resolvers, `project-context.loadProject` (passes `machineLocal` so A-03 labels are recorded as `<redacted>`), and `start-task.launchSpec` for the Claude executable.
  - `config-loader.mjs` `ENVS` and the source order gain the `KORDRUN_*` names.
- **Redaction:** values never appear in diagnostics, records or summaries. The leak scan already in `resolutionText` (`task-record.mjs:689-697`) covers the evidence.

### (e) Kordrun rename
- **Canonical names:**
  - user data `%LOCALAPPDATA%\Kordrun\agent-audit` and `$XDG_DATA_HOME/kordrun/agent-audit`;
  - project store `<tasks.scratch_dir>/agent-audit` when configured (Dayflow: `.dayflow/agent-audit`, unchanged), otherwise `.kordrun/agent-audit`;
  - reports under the same store directory;
  - service identity `kordrun-agent-audit`;
  - scheduled task name `Kordrun Agent Audit` (**unverified** current name in `collector-windows.mjs`); port 4320 unchanged.
- **Single-store rule, no split:**
  - Default tier: if the legacy default directory exists and the Kordrun one does not, use the legacy one (label `default`, note `legacy location`). If both exist, refuse with "two audit stores; migrate explicitly (step 9)". Otherwise use the Kordrun one.
  - Unconfigured project store: same rule with `.dayflow/agent-audit` versus `.kordrun/agent-audit`. This replaces the hardcoded paths at `plugin-runtime.mjs:134,141,147`, `agent-audit.mjs:13` and `audit-report.mjs:797,971`.
- **Collector:**
  - Health detection accepts both identities (`collector.mjs:200`).
  - New code emits `kordrun-agent-audit` only when it is installed, which is a step 9 action. The live service keeps running its old code.
  - `install` refuses when a legacy-named task or service exists. No path starts, stops or replaces a service.
- **Old entry points kept:** the `tools/workflow/*.mjs` paths, `/dayflow-*` launch in the unconfigured legacy CLI, and `DAYFLOW_*` reads.
- **Upgrade:** read-only; nothing is copied or moved. A historical store is used in place.

### (f) PR #9 profile behaviour
- No edits to `dispatch-profile.mjs` are planned.
- The regression tests listed in checklist row 7 must pass unchanged.
- New override cases go into the test writer's files.

### (g) Dayflow activation
- **Where:** worktree `c:/Users/mmiha/Programming/dayflow-kordrun-config`, branch `feat/2026-12-06-kordrun-config` from `2885467`.
- **Content:** the example with the "INACTIVE" `$comment` and the relative `$schema` removed, corrected per the survey (commands, cwd, CI names, docs, frontmatter, gradle paths). Provisional.
- **Before it lands:**
  - The Kordrun PR is merged with a runtime that consumes the file.
  - Dayflow's own validator and tests accept a root `kordrun.config.json` (**unverified**; survey).
  - No change under Dayflow `docs/tasks` (checked with `git diff origin/main -- docs/tasks`).
- **Legacy hook refusal options (Q1):**
  1. Remove Dayflow's legacy hooks and switch it to plugin hooks. This is a full migration (step 10 scope), changes Dayflow's validator, and risks Dayflow's existing `/dayflow-*` capture.
  2. **Recommended.** In a configured repository with legacy hooks, the runtime allows start, resume and bind, and keeps suppressing Kordrun hook capture (`:456`). The legacy hooks keep capturing into `.dayflow/agent-audit`, the same store, so there is no duplicate.
     - The start and resume summary states "token capture: legacy project hooks; Kordrun hook suppressed".
     - Unconfigured repositories keep the refusal.
     - Whether Dayflow's legacy hook attributes Kordrun bindings is **unverified**. If not, capture is reported as unavailable.
  3. Config-only PR with live tests in a temp clone with hooks stripped. This proves nothing about real use, and the active file stays unusable.
- **Isolated test:**
  1. `npm run pack:local` and record the archive SHA-256.
  2. Extract to a temp directory.
  3. In a disposable branch of the Dayflow worktree (never pushed or committed to the PR), run the relocated runtime for: `start` (configured), `resume`, `verify context|select`.
  4. Run the rendered `android-host-tests` line through PowerShell (`./gradlew.bat`) and Git Bash.
  5. `verify check`, `delivery-context`, `report`.
  6. Copy the outputs, hashes and exit codes into Kordrun task evidence, scanned for absolute paths and machine values.
  - Optionally add one live `/kordrun:task` Claude session with `--plugin-dir <temp>` (Q6).
  - Linux Gradle is covered by Dayflow's hosted Android CI only.
- **PR dependency:** the Dayflow PR body links the Kordrun PR and says "merge Kordrun #N first". The Dayflow PR stays draft until the Kordrun PR is ready.

## 4. Workstreams and ownership (at most 2 implementers + 1 test writer)

| WS | Role | Owns (exclusive writes) |
|---|---|---|
| A: config consumers | implementer 1 | `start-task.mjs`, `validate.mjs`, `task-record.mjs`, `project-context.mjs`, **`plugin-runtime.mjs` (single owner)**, `delivery.mjs`, `ci-readiness.mjs`, new `ci-inventory.mjs`, `verification.mjs` (if needed), edits to existing `tests/config-runtime`, `plugin`, `verification`, `delivery-context`, `ci-readiness` tests, `tools/workflow/workflow.test.mjs` (must stay unchanged), plugin skills `task`/`commit`/`ci` protocol text, `plugin/docs/{WORKFLOW,AUDIT}.md` |
| B: machine-local and rename | implementer 2 | new `machine-local.mjs`, `config-loader.mjs`, `agent-audit.mjs`, `audit-store.mjs`, `audit-report.mjs`, `collector.mjs`, `collector-windows.mjs`, `claude-settings.mjs` (if needed), their `*.test.mjs` and `tests/config-loader.test.mjs`, `package.json` and pack inclusion list for the new modules |
| T: new tests | test-writer | new `tests/{legacy-cli,validator-profiles,override-runtime,ci-inventory,machine-local,rename-compat,dayflow-equality,dayflow-live}.test.mjs` and shared fixtures in new files only |
| D: Dayflow | after A/B, a freed implementer slot or the coordinator | Dayflow worktree only |
| Docs | docs-updater, after integration | `docs/**`, README, AGENTS.md, CLAUDE.md, remaining plugin docs |

**Interfaces fixed before dispatch:**
- `resolveMachineLocal({flags, env, platform, home, fileLocation}) → {values, sources, diagnostics, warnings}`
- `projectStoreDir(root, policy)` and `userStoreDir(env)` (from B)
- `taskOverrides(root, taskPath, task)`
- the `task-override` record shape
- the `delivery-context` local-commit shape
- the `ci-inventory` facts and decisions shape

**Sequencing:**
1. Phase 1: A, B and T in parallel.
2. J1: A wires B's functions into `plugin-runtime`, `project-context` and `start-task`, then runs the scoped checks.
3. J2: stable snapshot, one check runner (full check, pack, relocated artifact).
4. Phase 3: WS-D with the J2 artifact hash.
5. Code review, at most 2 repair rounds; any repair re-runs J2 and, if the runtime changed, WS-D's live run.
6. Docs, final checks, PRs, CI.

## 5. Verification plan

- **Scoped:**
  - A: `node --test` for config-runtime, plugin, verification, delivery-context, ci-readiness, the new A tests and `workflow.test.mjs`.
  - B: config-loader, machine-local, rename-compat, agent-audit, collector (`DAYFLOW_REQUIRE_OVERRIDES`/`KORDRUN_REQUIRE_OVERRIDES=1` guard; no real ports, services or stores).
- **Full, stable snapshot, one runner:** `npm run check`, `npm run pack:local`, extract to temp, then the package/relocated-artifact test plus a manual runtime smoke from the extracted directory. Record the archive hash.
- **Windows (local):** all of the above; shell probes run on PowerShell 5.1, PowerShell 7 and Git Bash where present.
- **Linux:** hosted CI only. Local WSL availability is unknown; check once with `wsl -l -q` and do not install anything.
- **Dayflow live (Windows):** the configured flow in design (g); `gradlew.bat` via PowerShell and Git Bash; E-01..E-10 through the opt-in test. Hosted Dayflow Android plus tooling checks on its final head.
- **Labels:** every evidence entry is marked fixture, live-CLI or live-Claude. No live Claude claim is made without a session ID and audit record.

## 6. Material questions (one batch)

1. **Q1 Dayflow legacy-hook refusal.** Options: (1) migrate the hooks, (2) allow entry in configured repositories and keep the Kordrun hook suppressed, (3) config-only. **Recommend (2).**
2. **Q2 Store selection under the rename.** Options: (a) an existing legacy store wins until explicit step 9 migration, and both present means refusal; (b) always the Kordrun default with legacy read-only; (c) copy-migrate now. **Recommend (a).** (b) splits capture away from the live collector.
3. **Q3 `KORDRUN_*` and `DAYFLOW_*` both set and different.** Options: error, or Kordrun wins with a warning. **Recommend error** (prevents a split store), with a warning when they are equal.
4. **Q4 A lowered `max_turns` override blocks the role** when the installed `maxTurns` is higher (PR #9 D-01). Options: (a) accept blocking as the enforcement and document that the feature only works with definitions at or below the cap; (b) a non-blocking "cap not enforceable" warning (a contract conflict). **Recommend (a).**
5. **Q5 Legacy start-task in a configured repository.** Options: (a) delegate to the runtime start (runtime task, `/kordrun:*` launch); (b) keep the legacy task format and apply only the policy. **Recommend (a).**
6. **Q6 Live Dayflow evidence.** Options: (a) a CLI-driven configured flow from the relocated artifact with real Gradle, on a disposable uncommitted branch; (b) (a) plus one short live `/kordrun:task` Claude session (tokens; creates a throwaway audit, not committed). **Recommend (b)**, with the live session limited to startup and resume plus one dispatch-profile.

Proposed defaults, unless you object:
- Machine file location and format as in (d).
- Recorder concurrency enforcement for configured tasks only.
- `quote` required on overrides.
- New modules `ci-inventory.mjs` and `machine-local.mjs` added to the plugin artifact.
- Throwaway Dayflow tasks are never pushed.

## 7. Risks and contract conflicts to raise before closing items

- **R1:** Contract §5 and VALIDATION_CASES §7 defer the machine-local file to steps 7–9. Defining it now amends both, and the file-format cases come into scope.
- **R2:** Contract §5 and §11(k) and loader golden tests use `env:DAYFLOW_AUDIT_HOME` labels. The canonical label changes, so both must be amended.
- **R3:** D-01 blocking makes user-instruction `max_turns` lowering unusable with the shipped definitions (Q4).
- **R4:** Option 2 relaxes "duplicate capture refused" to "Kordrun capture suppressed". Whether Dayflow's legacy hook attributes Kordrun bindings is unverified, and token capture may be unavailable.
- **R5:** The CI inventory stays partly decision-based for matrix and dynamic workflows, including both projects' tooling matrices. "Closed" means derived where safe and audited decisions elsewhere.
- **R6:** The rename's service identity and install refusal are fixture-tested only. Live upgrade stays at step 9, and the live collector keeps legacy names.
- **R7:** Contract §13.3 says "activate only once consumed". The runtime that consumes it is unmerged until the Kordrun PR merges, so the merge order is mandatory.
- **R8:** Linux live Gradle through the rendered line is not exercised locally; Dayflow's hosted Android CI is the Linux evidence. This is an explicit remaining gate.
- **R9:** Dayflow example accuracy, E-xx, Gradle paths and the Dayflow validator's tolerance of a root config all wait on the survey and are provisional.
- **R10:** The loader's "evidence contains the instruction" is unverified (CONFIG_LOADER:99). The `quote` check narrows this but does not prove authorship.
- **R11:** The local-commit change to `delivery-context` output needs skill and protocol updates in the same PR.
- **R12:** `observed_*` and the `model` parameter override stay without live observation unless Q6(b) is approved.
- **R13:** Hosted CI results belong to the PRs. This task's committed snapshot cannot claim them.

Files referenced (all under `c:/Users/mmiha/Programming/kordrun/`):
- Brief and request: `docs/tasks/2026-12-06-step5-generalization-closeout/{prompts/001.md, agents/001-planner-prompt.md, agents/003-planner-resume-prompt.md}`
- Code: `tools/workflow/{plugin-runtime,start-task,validate,project-context,task-record,config-loader,delivery,verification,agent-audit,audit-report,collector}.mjs`, `tools/workflow/config-defaults.v1.json`
- Docs: `docs/{WORKFLOW_PLATFORM_ROADMAP,WORKFLOW_CONFIG_CONTRACT,CONFIG_LOADER}.md`, `docs/workflow-config/{VALIDATION_CASES.md, examples/dayflow.example.json}`
