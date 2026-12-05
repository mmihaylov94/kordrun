# Plan: configuration-aware task startup and resume (D001 draft)

Task: `docs/tasks/2026-12-05-config-aware-startup`. Feature workflow, branch `feat/2026-12-05-config-aware-startup`, base `origin/main` at `7f7f36a`. The request in `prompts/001.md` sets the scope. This is a draft: the four material questions in section 9 are still open, and the critic gate has not run.

## 1. Goal

Connect the existing loader (`tools/workflow/config-loader.mjs`) to the plugin runtime's `prepare`, `start`, `resume`, `bind`, `record`, `report`, `fingerprint` and `hook` commands.

- **Configured repositories** use their validated settings for startup and resume.
- **Each configured task** keeps immutable, hashed `config-resolution` evidence in the existing recorder, plus the raw launch arguments in `task.json`.
- **Unconfigured bootstrap repositories and historical audits** keep their current behaviour. Missing provenance is reported as "configuration not recorded" and is never backfilled.
- **The installed plugin artifact** carries the loader, defaults, schema and version metadata, and works from an unrelated repository.

## 2. Exclusions

- Configured-command execution and shell rendering. `resolveCommandArgv` is not called by the runtime.
- CI-readiness evaluation (Q-01 to Q-11).
- Machine-local inputs. The runtime passes no `machineLocal` (no flags, env, file or defaults), so `effective.machine` is always null. The location and format of a machine-local file are not designed here.
- Collector and service changes, PostgreSQL, the `dayflow-*`/`DAYFLOW_*` rename, and the checkout audit store at `.dayflow/agent-audit` (see Q4).
- The legacy `start-task.mjs` CLI (`main`, `launchSpec`, `/dayflow-*` launch) and the Dayflow templates. Their behaviour stays byte-for-byte the same.
- Validator profiles (`validate.mjs`), and enforcement by the test/CI skills of configured commands or checks.
- Recording task overrides that come from a user instruction (`/task/delivery_mode`, profile, caps or `extra_verification` from prompts). Only launch-argument overrides are recorded in this slice.
- Activating config in Kordrun or Dayflow. AC-17 (no `kordrun.config.json` in this repo) still holds.
- Editing the schema file. Its title still says "consumers not migrated"; changing it would break the AC-20 pinned-string tests, so the docs carry the status instead.
- Installing or replacing the user's plugin, changing `~/.claude` or global settings, and npm publication.
- Changing this task's own bootstrap audit identity.

## 3. Acceptance criteria

1. **Repository root.** Configuration is always loaded with `repositoryRoot = rootAt(cwd)` (the consuming repository's git top level), never relative to the plugin directory.
2. **Configured mode and invalid configuration.**
   - Any directory entry named `kordrun.config.json` at the root puts the runtime in configured mode.
   - If the loader returns diagnostics, `prepare`, `start`, `resume`, `bind`, `record`, `report` and `fingerprint` print every `diagnostic.message` and the warnings, then exit non-zero.
   - That happens before any write: no exclude-file change, no fetch, no switch, no task files.
   - There is never a fallback to bootstrap defaults.
   - A config file that exists but is untracked or ignored at HEAD is refused ("kordrun.config.json must be committed").
3. **Start honours the configured policy.**
   - It uses `repository.remote` for fetch, `set-head` and the `<remote>/` refusal.
   - It uses `repository.default_branch`, `protected_branches`, `tasks.new_task.base` (the default base), `tasks.branch_prefixes` for generated names and the bug rule, `tasks.root` for the task path, and `tasks.scratch_dir` for scratch.
   - Existing safeguards stay: clean tree, fast-forward only, occupied-worktree refusal (left to git), divergence refusal, `--base` refused when a branch is reused, and no stash, reset, forced switch or force-push.
4. **Validation order and recovery.**
   - Project-level validation runs before any mutation. Full task-level validation (on a proposed `task.json`) runs before the switch.
   - A difference in whether the config file exists, between the checkout and the selected base or branch, is refused before any mutation.
   - Content differences are re-validated after the switch.
   - Any failure after the switch, before task files are written, restores the original HEAD and branch refs without stash, reset or force.
   - If restoration itself fails, the message names the exact state and the manual steps.
5. **Initialization commit point.**
   - `task.json` is written last.
   - A directory without `task.json`, or a configured `task.json` without a start `config-resolution` record, is never treated as initialized. Start and resume refuse both with an explicit "initialization incomplete" message.
   - A write failure before `task.json` removes only the files and directories this run created.
6. **`task.json` additions** for every new runtime task:
   - `launch_arguments: {slug, workflow, branch, base}`, raw values or null.
   - Configured tasks also get `configuration: {mode: "configured", file: "kordrun.config.json", project_id}`.
   - The legacy `startTask` output keeps its existing key set when `runtime` is unset.
7. **`config-resolution` records** (contract §10, A-01 to A-06):
   - They are appended through the existing recorder, and their evidence is verified on every read.
   - The evidence file holds the loader's `resolution` and `warnings`. It never holds `config`, an absolute path or a machine value.
   - `applied_overrides` contains the launch-argument entries, with evidence `<taskPath>/task.json`.
   - A failed resolution writes no record (A-05).
   - The coordinator cannot submit this record type through `record --input`.
8. **Resume.**
   - Configuration is re-resolved on every `resume`, which is also the follow-up entry point.
   - Unchanged sources append nothing. Changed sources append a record carrying the diagnostic "configuration changed since the last resolution" and the changed source labels. Earlier records and evidence stay byte-identical.
   - Invalid config, a fixed-field conflict (the loader's section 6 diagnostic, whose fix says "start a new task"), a changed `project.id`, or a missing config file all stop the resume.
   - A task outside `tasks.root` stops with the exact text "record is outside tasks.root; changing tasks.root with existing records is unsupported in v1".
9. **Historical compatibility.**
   - Bootstrap tasks in unconfigured repos resume unchanged and report `configuration: "configuration not recorded"`.
   - A historical task in a now-configured repo follows Q1.
   - Older record files stay readable.
   - `tools/workflow/workflow.test.mjs` passes unchanged (A-07).
10. **Custom root.**
    - Binding, hook capture, recording, follow-up start/finish, `report` and `report --follow-up` work for `<tasks.root>/<id>`.
    - `fingerprint` excludes exactly `<tasks.root>/` in configured repos. The default exclusion and the hash byte sequence are unchanged.
    - `record` and `bind` refuse, with "run runtime resume first", when source hashes differ from the latest resolution.
11. **Coordinator output.** `start` and `resume` print a safe summary in three groups: settings the runtime enforces, settings given to the coordinator as guidance but not enforced, and consumers that remain unmigrated. Warnings are included. The summary contains no machine values.
12. **Model provenance follows Q2.** `configured_*`, `requested_*` and `observed_*` stay distinct, and none is fabricated.
13. **Packaging.**
    - The plugin allowlist adds the config modules, `config-defaults.v1.json`, `docs/workflow-config/project-config.v1.schema.json`, a generated minimal `package.json` (version metadata) and the new runtime module.
    - The build stays deterministic, and every relative import or asset URL resolves inside the artifact.
    - The installed artifact (temp Claude home, unrelated temp repo, artifact copied away from the source) runs the full configured flow.
    - The artifact contains no audits, no `kordrun.config.json` and no secrets.
14. **Documentation** separates what is delivered from what remains. AGENTS.md and CLAUDE.md stay consistent. Kordrun stays unconfigured.
15. **Verification.** Scoped checks run during the work, then one full `npm run check` on the frozen integrated snapshot, then Linux and Windows CI on the final PR head.

## 4. Code map (current hardcoded consumers and what happens to them)

| Location | Hardcoded today | This slice |
| --- | --- | --- |
| `plugin-runtime.mjs:17` `taskPattern`, `:35-42` `taskAt` | `docs/tasks/<id>` | Generic safe task path; root membership comes from config (configured) or the old pattern (bootstrap) |
| `plugin-runtime.mjs:55-68` `prepare` | `.kordrun`, `.dayflow/agent-audit` | Scratch is `tasks.scratch_dir` (must already be git-ignored; no exclude written for it), or `.kordrun` when unset (Q4). The `.dayflow/` local exclude is kept for the store |
| `plugin-runtime.mjs:72` | refuses any config | Removed and replaced by configured mode |
| `plugin-runtime.mjs:74-76` | `origin` fetch, `set-head`, `symbolic-ref` | Configured remote and `default_branch`; bootstrap unchanged |
| `plugin-runtime.mjs:79` `forbiddenBasePaths` | refuses config on the base | Replaced by the config-presence comparison (section 5.1, step S8) |
| `plugin-runtime.mjs:101-127` `captureHook` | `taskPattern`, `configured_*` from frontmatter | Generic path; `configured_*` per Q2; still never runs the loader (hot path) |
| `start-task.mjs:52-56, 60, 64, 70, 82-87, 122-123` | `origin/` refusal, `feat/`/`bug/`, `docs/tasks/`, origin default | Parameterized by a `policy` option; the legacy defaults reproduce today's behaviour |
| `start-task.mjs:186-210` CLI, `:30-37` `launchSpec` | Dayflow launcher | **Unmigrated** |
| `task-record.mjs:59-65` `taskDirectory` | `docs/tasks` regex | `tasksRoot` option, default `docs/tasks` |
| `task-record.mjs:69-123, 124, 155-222, 273-306` | event types and views | New `config-resolution` type, evidence path, views |
| `agent-audit.mjs:209` `bindTask` | `docs/tasks` regex | `tasksRoot` option |
| `agent-audit.mjs:13` `STORE`, `:324` `userStoreDir` | `.dayflow/agent-audit`, `DAYFLOW_*` | **Unmigrated** (Q4) |
| `audit-report.mjs:23` `safeTask`, `:157-167`, `:494`, `:599`, `:657-677` | `docs/tasks` | Bindings and saved snapshots get generic safe-path validation. The requested task must be under `tasksRoot`. `exportSaved` takes `tasksRoot`. The `--all` and `--saved` output under `.dayflow/` is unmigrated |
| `fingerprint.mjs:14-17, 42, 59-78` | excludes `docs/tasks/` | `exclude` option threaded through `manifest`, `validateManifest`, `compareManifests` and `main`; `hashFiles` untouched |
| `config-loader.mjs:312, 881-955` | `task.json` read only from disk | Additive `task.record` option (section 5.4). No new export, so the AC-1 export test stays valid |
| `config-loader.mjs:928-952` | — | Checks only `id`, `workflow`, `branch`, `branch_mode`, `base_ref`. Unknown `task.json` fields are **not** rejected, so `launch_arguments` and `configuration` need no loader change. Launch-argument verification works as is: evidence must equal `<path>/task.json` and values must equal the record |
| `config-loader.mjs:1379-1393` | — | `resolution` is already safe (redacted, no absolute paths; machine values `<redacted>` or null). `config.machine` is clear text and is never serialized |
| `config-loader.mjs:268, 272` | reads `../../docs/workflow-config/...schema.json` and `../../package.json` | The artifact mirrors this layout (section 5.7) |
| `scripts/plugin-package.mjs:11, 41-45` | 7 runtime files | Allowlist extended |
| `tests/plugin.test.mjs:56, 94, 99` | runtime list; expects `/not supported/` and `/Selected base requires unsupported/` | Must be updated |
| `tests/config-contract.test.mjs:457-463` | asserts the artifact has **no** loader | Must be inverted |
| `tests/config-contract.test.mjs:445` | test file list | Add the new test file |

## 5. Design

### 5.1 Start sequence in configured mode

S0. `root = rootAt(cwd)`, then `requireUnmigratedHooksAbsent`.

S1. Detect the config file with `lstat`. Absent means the bootstrap path, which is today's behaviour plus `launch_arguments` and the presence rule in S8. If present, require it to be tracked at HEAD (`git ls-files --error-unmatch`). The clean-tree check already covers local modification.

S2. `loadConfig({repositoryRoot: root, platform: platformFromNode(process.platform)})` with no task and no `machineLocal`. If it fails, print the diagnostics and exit. Nothing has been mutated.

S3. Build the policy from `config`: remote, `default_branch`, `protected_branches`, prefixes, `tasks.root`, `scratch_dir`, `new_task.base`, `project.id`.

S4. `planTask`, read-only: validate arguments, compute `id` and `taskPath = <tasks.root>/<id>`, apply the branch syntax rule (the `<remote>/` and `refs/` refusal is parameterized), require a clean tree, and require that the task path does not exist. If an untracked partial directory exists, say "incomplete initialization; remove it".

S5. Local exclude: `.dayflow/` (the store), plus `.kordrun/` only when it is the fallback scratch. Create the scratch directory.

S6. `git fetch --prune <remote>`, then `git remote set-head <remote> --auto`. These touch refs only, as today.

S7. `planTask`, read-only: branch mode, `baseRef` and `baseCommit` (the default base is `new_task.base`), divergence, refusal of `--base` with reuse, refusal of an existing auto-named branch, refusal if the task record already exists on the base.

S8. Compare configs, read-only: `git ls-tree <baseCommit> -- kordrun.config.json`.
- Presence differs from the checkout: refuse. The fix is to start from a checkout of that commit (`git switch --detach <base>`) or a worktree.
- Target entry is not a regular blob (for example mode 120000): refuse.
- Otherwise note whether the blob equals `HEAD:kordrun.config.json`.

S9. Build the proposed `task.json` bytes. Fields: `id`, `created_at`, `workflow`, `branch`, `branch_mode`, `base_ref`, `base_commit`, `session_id: null`, `delivery`, `initial_state`, `runtime`, `runtime_artifact`, `default_branch` (configured value), `launch_arguments`, `configuration`. Then run `loadConfig` with `task: {path: taskPath, overrides: launchOverrides, record: bytes}`. This applies the loader's own bug-prefix, branch-refusal, base-reuse, outside-root and evidence-mismatch rules before the switch. On failure, print the diagnostics and exit.

S10. Capture the original HEAD (branch name, or the commit if detached). `applyTask` performs the switch, the fast-forward and the existing post-switch checks (HEAD, branch, clean tree, no symlink in the task path).

S11. Run the same `loadConfig` call again on the switched tree. This result is authoritative. Then compare the decision inputs with S2/S9: `project.id`, remote, `tasks.root`, `default_branch`, the workflow prefix (when the branch was auto-generated) and `new_task.base` (when the base was defaulted). On failure or mismatch, run recovery (5.2) and exit with the diagnostics. Nothing has been written.

S12. `initializeTask` (section 5.4 interface):
- create the task directory exclusively (parents recursively, then the final segment without `recursive`);
- write `prompts/001.md`, then `config/001-resolution.json` (`wx`), then `records/000001.json` (`config-resolution`, phase `start`), then the generated `status.md` and `agents/execution.md`;
- write `task.json` last (`wx`, the S9 bytes, which equal the S11 hash input).

A configured task has no handwritten `status.md`. Passing `--adopt-legacy` later is harmless.

S13. Print the summary (section 5.6).

### 5.2 Recovery after a failure following the switch (before any task write)

1. Return with `git switch <orig>`, or `git switch --detach <origCommit>` if HEAD was detached.
2. Undo the branch change by mode:
   - `new`: `git update-ref -d refs/heads/<b> <baseCommit>` (conditional and lossless).
   - `existing-remote`: `git branch -d <b>` after checking that the ref still equals `baseCommit`. It passes the merged-into-upstream check and removes the upstream config.
   - `existing-local` with a fast-forward: `git update-ref refs/heads/<b> <localCommit> <baseCommit>`.
3. Re-verify HEAD, the branch and a clean tree.
4. If any step fails, stop and report the failing step, the current branch and HEAD, and the exact manual commands. No stash, reset or force is ever used.

A write failure in S12 before `task.json` removes the created files and directories in reverse order, then runs the same recovery.

### 5.3 Resume sequence (`resume <task-dir> [--workflow]`; follow-up enters here)

R1. Validate the path (generic safe relative path whose last segment is a task id). Read `task.json` safely (64 KiB limit). Check `id` against the directory name, `runtime`, `workflow`, and that the current branch equals `task.branch`.

R2. The task is configured if `task.configuration.mode === "configured"` or any `config-resolution` record exists.

R3. Configured task:
- Config file missing: stop with "task was initialized with configuration; kordrun.config.json is missing on <branch>; restore the committed file. A configured task never resumes unconfigured."
- Otherwise run `loadConfig` with `task: {path, overrides: launchOverrides(task.launch_arguments)}`. On failure, stop with the diagnostics.
- `project.id` must equal the recorded `configuration.project_id` and the latest record's `project_id`. If not, stop: "task identity (project.id, task ID) is fixed; restore project.id or start a new task".
- `readTaskRecords` (integrity), with `tasksRoot` = configured root.
- If the task is configured by marker but has no start record, stop with "initialization incomplete".
- `changedSources(latest.resolution, resolution)`. If empty, report "unchanged since record N". Otherwise `appendConfigResolution(phase: "resume")`.

R4. Bootstrap or historical task in an unconfigured repo: today's checks and `readTaskRecords`. Output adds `"configuration": "configuration not recorded"`.

R5. Bootstrap or historical task in a now-configured repo: Q1. The recommended behaviour is the R3 resolution without launch overrides (unless `launch_arguments` exists), then append the first record with phase `resume` and the note "configuration recorded from this resume; earlier configuration not recorded". From then on the task counts as configured.

`bind` and `record` on configured tasks run the R3 resolution without appending. They refuse on failure, and refuse on any source change ("configuration changed since the last resolution; run runtime resume <task> first"). `report` and `fingerprint` require a successful project load (for `report`, a task inside `tasks.root`). The hook never runs the loader.

### 5.4 Record schema and settled interfaces

**Stored event** (record `schema_version` 1, unchanged envelope):

```json
{ "type": "config-resolution", "phase": "start" | "resume",
  "project_id": "<id>", "task_id": "<YYYY-MM-DD-slug>",
  "changed_sources": ["kordrun.config.json", "shared"],
  "note": null | "configuration changed since the last resolution" | "<historical adoption note>",
  "resolution_path": "config/NNN-resolution.json" }
```

- `resolution_path` must match `^config/[0-9]{3}-resolution\.json$`, and NNN must equal the record's ordinal among `config-resolution` records.
- Evidence is the existing `{path, algorithm: sha256-utf8-lf-v1, sha256}`.
- On read, the parsed evidence must satisfy `resolution.task_id === event.task_id === directory id` and `resolution.project_id === event.project_id`.
- `config-resolution` never changes worker, follow-up or delivery state.

**Evidence file**, `JSON.stringify(x, null, 2) + "\n"`, written once with `wx`:

```json
{ "schema_version": 1, "kind": "kordrun-config-resolution", "resolution": <loader resolution>, "warnings": [<loader warning diagnostics>] }
```

**Changed sources** are keyed by layer, plus label for task-layer files, with the shared layer keyed as `shared`. A source counts as changed if it was added or removed, its `sha256` differs, or the shared label (version) differs.

**Generated views.**
- Ledger row: `config-resolution | — | <phase> / project <id> / changed: <labels|none>`, with links to the record and the evidence.
- Status: a `Configuration:` line appears only when at least one such record exists (latest sequence, project id, latest changed sources).
- Start-only state: Stage "Initialized; configuration recorded"; Next "Begin the workflow from prompts/001.md."
- Views of tasks without these records are unchanged.

**Interfaces** (frozen before parallel work starts):

- `config-loader.mjs`: `loadConfig({..., task: {path, overrides?, record?}})`. `record` is a string or `Uint8Array` holding proposed `task.json` bytes and replaces the disk read. The task-phase rules, the label `<path>/task.json` and `sourceHash(bytes)` stay the same. A bad type throws `ERR_KORDRUN_ARGUMENT`. No new exports, and no `process.*` use.
- `task-record.mjs`:
  - `readTaskRecords(root, taskPath, {tasksRoot='docs/tasks'})`; `recordTask(root, taskPath, input, {adoptLegacy, tasksRoot})`, which rejects `config-resolution` input; `renderTask(..., {adoptLegacy, tasksRoot})`; `readFollowUp(root, taskPath, id, {tasksRoot})`.
  - `initializeTask(root, taskPath, {taskBytes, prompt, resolution, warnings, tasksRoot})` returns `{record, evidencePath}`.
  - `appendConfigResolution(root, taskPath, {phase, resolution, warnings, changedSources, note, tasksRoot})`.
  - `configResolutions(root, taskPath, {tasksRoot})` returns `[{sequence, recorded_at, event, resolution, warnings}]` from verified evidence.
- `agent-audit.mjs`: `bindTask(root, taskPath, sessionId, {tasksRoot='docs/tasks'})`.
- `audit-report.mjs`: `aggregate(events, bindings, {taskPath, now, tasksRoot})`, `exportReport(root, taskPath, {..., tasksRoot})`, `exportSaved(root, {now, tasksRoot})`, `aggregateSaved` (generic path validation), `main(argv, root, {tasksRoot})`.
- `fingerprint.mjs`: `manifest(cwd, {exclude='docs/tasks'})`, `fingerprint(cwd, opts)`, `validateManifest(v, {exclude})`, `compareManifests(a, b, {exclude})`, `main(argv, cwd, {exclude})`.
- `start-task.mjs`:
  - `planTask(options)` (read-only) returns the plan; `applyTask(plan)` switches and verifies; `recoverSwitch(plan, original)`.
  - `startTask` composes them, so legacy behaviour is identical.
  - New options: `policy: {remote, tasksRoot, prefixes, protectedBranches, defaultBranch}` and `launchArguments`, the latter written only when `runtime` is set.
- New `project-context.mjs`, included in the artifact:
  - `detectConfig(root)`, `loadProject(root, {task})`, `policyFrom(result | null)`, `launchOverrides(taskPath, launchArguments)`, `changedSources(prev, next)`, `summary(...)`, `failure(result)`.
  - It is the only runtime place that calls `loadConfig`. `platformFromNode(process.platform)` is used here, never inside the loader.

### 5.5 Launch arguments

`launch_arguments` holds the raw CLI values: `slug`, `workflow`, `branch`, `base`, each null when omitted. The prompt-file path is excluded because it may be absolute.

Overrides: for each non-null `workflow`, `branch` or `base`, add `{pointer: "/task/<f>", value, source: "launch-argument", evidence: "<taskPath>/task.json"}`. The loader checks each value against the record. `base` is compared only for `branch_mode: new`, and `--base` with reuse is already refused.

### 5.6 Coordinator summary (stdout JSON, `configuration` member)

- **`status`**: `recorded`, `unchanged`, `appended` or `configuration not recorded`; plus `project_id`, the record and evidence paths, `changed_sources` and `warnings` (messages).
- **`enforced`** (by the runtime): remote, `default_branch`, `protected_branches`, `new_task_base`, `branch_prefixes`, `tasks_root`, `scratch_dir`.
- **`guidance`** (shown so the coordinator follows them on top of project instructions; never relaxes a shared gate; not enforced by the runtime): `commands` (IDs, argv, cwd; never executed by the runtime), `verification.rules`, `ci.required_checks`, `manual_acceptance`, `docs`, `concurrency`, effective `agents.profiles`, `delivery_mode`.
- **`unmigrated`** (fixed list): machine-local inputs; the `.dayflow/agent-audit` store and `DAYFLOW_*`; user-instruction override recording; the legacy `start-task` CLI; validator profiles; CI-readiness evaluation; shell rendering.

`prepare` prints `{configured, scratch_dir, store_dir}`. The skills tell the coordinator to save prompts and record inputs in that scratch directory.

### 5.7 Packaging layout

The artifact adds:
- `tools/workflow/{config-loader,config-schema,config-json,project-context}.mjs`
- `tools/workflow/config-defaults.v1.json`
- `docs/workflow-config/project-config.v1.schema.json`
- a generated `package.json` containing only `{"name":"kordrun","version":<source package.json version>,"private":true}`

The loader therefore finds its assets unchanged, and `shared:<version>` and the defaults hash match a source run. The build throws on a name collision. Text normalization (CRLF to LF, BOM strip) keeps `sourceHash` stable.

## 6. Ownership split (at most 3 active agents)

| Worker | Owns | Starts when |
| --- | --- | --- |
| I1 implementer | `tools/workflow/plugin-runtime.mjs`, `tools/workflow/start-task.mjs`, new `tools/workflow/project-context.mjs` | Section 5.4 interfaces are accepted |
| I2 implementer | `tools/workflow/task-record.mjs`, `audit-report.mjs`, `agent-audit.mjs`, `fingerprint.mjs`, `config-loader.mjs` (the `task.record` option only), `scripts/plugin-package.mjs` | Same time |
| T1 test writer | new `tests/config-runtime.test.mjs`, new `tests/runtime-fixtures.mjs`, `tests/plugin.test.mjs`, `tests/config-contract.test.mjs` (AC-17/D-a inversion, test list), `tests/config-loader.test.mjs` (`task.record` cases), `package.json` (`scripts.test` line only) | Same time, against the interfaces |
| Docs (after join, read-only drafting during verification) | `plugin/docs/{WORKFLOW,FOLLOW_UP,AUDIT}.md`, `plugin/skills/{task,bug,follow-up}/SKILL.md` (scratch from `prepare`, configuration summary, Q2 dispatch text), `plugin/README.md`, `docs/CONFIG_LOADER.md` (status, `task.record`, remove the "stale plugin text" limit, Not delivered), `docs/WORKFLOW_CONFIG_CONTRACT.md` (status line, §1 filename sentence, §13 progress note, new §15 decisions), `docs/workflow-config/VALIDATION_CASES.md` §18 (coverage for L-03 to L-06, A-01/A-03/A-05/A-06 record writing, the AT-06 part), `docs/WORKFLOW_AUDIT_RECORDS.md` (new event type), `docs/WORKFLOW_PLATFORM_ROADMAP.md` (status and step 5 progress), `docs/USER_WORKFLOWS.md` (bootstrap limits), `README.md`, `AGENTS.md` and `CLAUDE.md` together | Writers joined |

Nobody edits `tools/workflow/workflow.test.mjs`, the schema file or anything Dayflow. Writers do not run shared checks concurrently.

## 7. Verification

**Integration tests for T1.** They use isolated temp repos (cloned with `-o upstream`, default branch `trunk`, `tasks.root: work/audit`, `scratch_dir: .scratch` in `.gitignore`, prefixes `feature/` and `fix/`, `protected_branches: [release]`) and `DAYFLOW_REQUIRE_OVERRIDES=1`:

- **RT-01 Feature start.** Branch name, base `upstream/trunk`, task path, `launch_arguments` and marker, record 1 with hashed evidence, scratch reported, no `.kordrun`, generated status.
- **RT-02 Bug start.** `fix/`; `--workflow bug --branch bug/x` gives `cross.bug-prefix` with the checkout unchanged.
- **RT-03 Branch reuse.** Local, remote-only, fast-forward, `--base` with reuse refused, divergence refused, occupied worktree refused.
- **RT-04 Refusals before the switch.** `release`, `trunk`, `main`, `upstream/x`.
- **RT-05 Invalid config** (syntax, schema, scratch not ignored). `prepare` and `start` fail with formatted diagnostics; exclude file, refs and tree unchanged.
- **RT-06 Untracked or ignored config** is refused.
- **RT-07 Base and config differences:**
  - (a/b) presence differs either way: refused, HEAD unchanged;
  - (c) compatible content change: accepted, and the evidence hash equals the target blob;
  - (d) target changes `tasks.root` or a prefix: recovered, original branch restored, new branch deleted, no task directory;
  - (e) target invalid: recovered;
  - (f) existing-local branch fast-forwarded and then rejected: ref restored;
  - (g) existing-remote rejected: local branch deleted.
- **RT-08 Initialization incomplete.** A partial directory without `task.json`, and a configured `task.json` without a start record, are both refused.
- **RT-09 Unchanged resume** appends nothing; records byte-identical.
- **RT-10 Valid config change** appends a record with the "configuration changed since the last resolution" diagnostic and changed sources; earlier files byte-identical.
- **RT-11 / RT-12 Invalid or removed config** stops; nothing appended.
- **RT-13 Fixed identity.** Bug-prefix change, branch added to `protected_branches`, `project.id` change, tampered `launch_arguments` (`task.evidence-mismatch`).
- **RT-14 Task-root move** gives the exact text.
- **RT-15 Follow-up.** Resume, bind, follow-up start/finish in the custom root; `record` refused after a config change until resume.
- **RT-16 Launch arguments.** Raw values recorded, `applied_overrides` entries present; default start has nulls and no entries.
- **RT-17 Redaction canary.** Scan the task directory and stdout for the absolute root, home and a canary `DAYFLOW_AUDIT_HOME`. Credential-shaped config strings appear as `<redacted>`, and warnings are present in the evidence.
- **RT-18 History.** Bootstrap resume reports "configuration not recorded" and appends nothing; Q1 adoption; afterwards config removal fails; old fixture records still readable.
- **RT-19 Custom root.** Bind, hook (`configured_*` per Q2), dispatch/result, `report`, `report --follow-up`; `fingerprint --manifest` excludes `work/audit/` and keeps a plain `docs/tasks/x` file; compare gives 0 after an audit-only change and 1 after a source change.
- **RT-20 Installed artifact.** Build, install into a temp home, copy the artifact to another temp directory; static check that the import and asset closure stays inside the artifact; full CLI flow from an unrelated configured repo; `shared_defaults.sha256` equals the source defaults; invalid config refused.
- **RT-21** Existing bootstrap plugin tests still pass, plus `launch_arguments`.

**Loader tests (T1):** `task.record` produces the same resolution and hash as the file-based form; bad type throws; outside-root and evidence-mismatch work with an in-memory record.

**Scoped commands**, run once per stable snapshot by one runner:

```
node --test tests/config-loader.test.mjs tests/config-contract.test.mjs
node --test tests/config-runtime.test.mjs tests/plugin.test.mjs
node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs
node --test tests/package.test.mjs   # only if packaging or the files list change
```

**Full check:** one `npm run check` on the frozen integrated snapshot, after all writers join and `runtime fingerprint --manifest` is captured. Reuse it for prose-only deltas by comparing manifests. Then confirm both required Linux and Windows CI checks on the final PR head. Symlink cases skip on `EPERM`, following the existing pattern.

## 8. Risks and open uncertainty

- **Tests on Windows.** The fixture remote name and branch deletion behave the same with `git branch -d`, but RT-07(g) has to be checked on Windows CI.
- **Profile control.** I have not checked whether the Agent tool can select effort or `max_turns` per call (Q2 assumes it can select model only).
- **Hook cost.** Reading verified resolution evidence in the hook (Q2-A) costs a little time on bound sessions only, and the hook stays fail-soft.
- **Fingerprint manifests.** A manifest saved before a `tasks.root` change is not comparable afterwards. That case is unsupported in v1 anyway, and the plan documents it.

## 9. Material questions for the user (one batch)

1. **A historical bootstrap task resumed after the repo adds `kordrun.config.json`.** Choices: (A) re-resolve and, if valid, append the first `config-resolution` record without backfilling, report the earlier period as "configuration not recorded", and treat the task as configured from then on; or (B) refuse to resume until the config is removed. **Recommended: A.**
2. **`configured_model` and `configured_effort` for configured tasks.** Choices:
   - (A) Take them from the task's latest recorded `configured_profiles` (the contract §10 meaning; null if unreadable). The coordinator passes the effective model in Agent calls when it differs from the installed agent definition, and records that as `requested_*`. Effort and `max_turns` stay the installed values, reported as an unmigrated fallback.
   - (B) Keep installed frontmatter and label it unmigrated.

   **Recommended: A.**
3. **Config difference between the checkout and the selected base or branch.** Choices: (A) refuse presence differences before mutation, and allow content differences with validation after the switch plus automatic lossless recovery; or (B) refuse any difference before mutation. **Recommended: A.**
4. **Scratch location.** Choices: (A) prompt and record inputs go to `tasks.scratch_dir`, or `.kordrun/` (locally excluded) when it is unset, while the binding/event store stays at `.dayflow/agent-audit` until the collector and naming migration; or (B) move the store under `tasks.scratch_dir` now, which adds config loading to the hook path and affects collector compatibility. **Recommended: A.**

## Relevant files

- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\prompts\001.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\agent-audit.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\fingerprint.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\config-contract.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md
- c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md
