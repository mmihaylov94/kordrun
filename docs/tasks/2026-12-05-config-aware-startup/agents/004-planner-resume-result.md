# Final plan (revision 2): configuration-aware task startup and resume

**Basis:**
- **Request:** `prompts/001.md`.
- **User answers:** `clarifications.md`. C1: validate the target configuration in a temporary detached worktree and never rewind refs automatically. C2: a historical task adopts configuration from the resume onward, with no backfill.
- **Agent choices and critique dispositions:** `decisions.md` D-01 (Q2-A with safeguards, Q4-A) and D-02 (every critic finding accepted; M4 kept as a named A-03 deferral; m1 means `config-loader.mjs` stays unmodified).

This plan stands alone. It replaces the draft.

---

## 1. Goal

Connect the existing loader to the plugin runtime commands `prepare`, `start`, `resume`, `bind`, `record`, `report`, `fingerprint` and `hook`.

- Configured repositories use their validated settings.
- Each configured task keeps immutable, hashed `config-resolution` evidence in the existing recorder, plus its raw launch arguments in `task.json`.
- Unconfigured bootstrap repositories and historical audits keep their current behaviour. Missing provenance is reported as "configuration not recorded" and is never backfilled.
- The installed plugin artifact contains the loader, the defaults, the schema and the version metadata, and works from an unrelated repository.

## 2. Exclusions

- **Commands and CI.** No execution or shell rendering of configured commands. No CI-readiness evaluation (Q-01 to Q-11).
- **Machine-local inputs.** None are passed (no flags, environment, file or defaults), so `effective.machine` stays null.
  - **A-03 is a named deferral, not covered.** Passing the environment would turn a relative `DAYFLOW_AUDIT_HOME` from "store unavailable" into a startup error.
- **Collector and naming.** No collector, service or PostgreSQL work. The `.dayflow/agent-audit` binding/event store and the `DAYFLOW_*` names stay as they are (D-01 Q4).
- **Legacy code.** The `start-task.mjs` CLI (`main`, `launchSpec`), the Dayflow templates and `validate.mjs` profiles are untouched. The legacy CLI's file bytes stay identical (A-07).
- **Overrides.** User-instruction overrides (delivery mode, profiles, caps, `extra_verification`) are not recorded. Only launch-argument overrides are.
- **Unmodified files.** `config-loader.mjs`, `tools/workflow/workflow.test.mjs`, the schema file (its pinned title, AC-20) and anything in Dayflow.
- **Repository and user setup.** No `kordrun.config.json` in this repository (AC-17). Nothing is installed into the user's `~/.claude`. No global settings change. No npm publication.
- **This task's audit.** Its own bootstrap audit identity is unchanged.

## 3. Acceptance criteria

1. **Root.** The loader always gets `repositoryRoot` = `rootAt(cwd)` of the consuming repository (or the temporary worktree of that repository, section 5.1). It never uses the plugin directory.
2. **Configured mode and invalid configuration.**
   - Any directory entry named `kordrun.config.json` puts the runtime in configured mode.
   - The file must be tracked at HEAD and unmodified, otherwise the command stops with "commit or restore kordrun.config.json".
   - When the loader returns `ok: false`, every command prints each `diagnostic.message` plus the warnings, exits non-zero and writes nothing.
   - There is never a fallback to bootstrap defaults.
3. **Start honours the configuration.**
   - It uses `repository.remote` (fetch, `set-head`, the `<remote>/` refusal), `default_branch`, `protected_branches`, `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` and `tasks.scratch_dir`.
   - Existing safeguards stay: clean tree, fast-forward only, occupied-worktree and divergence refusals, `--base` refused with a reused branch, and no stash, reset, forced switch, force-push or automatic ref rewind.
4. **Target validation (C1).**
   - If the checkout and the base/branch disagree on whether `kordrun.config.json` exists, startup stops before any worktree or switch.
   - Otherwise a configured target is fully validated in a temporary detached worktree outside the repository before the switch. That worktree is always removed, with `git worktree prune` as the fallback. Its path is never printed or recorded.
   - Any failure after the switch writes no task files and prints the exact state and manual commands (section 5.2).
5. **Commit point.**
   - In both runtime modes, `task.json` is written last. The legacy CLI keeps its old order.
   - A task directory without `task.json`, or a configured `task.json` without a `config-resolution` record, is never treated as initialized.
   - If writing fails, only the files this run created are removed.
6. **`task.json`.**
   - Every new runtime task gets `launch_arguments: {slug, workflow, branch, base}` (raw values, or null when not given).
   - Configured tasks also get `configuration: {mode: "configured", file: "kordrun.config.json", project_id}`.
7. **Evidence.**
   - `config-resolution` records go through the existing recorder. Evidence is the loader's `resolution` plus `warnings`. It never contains `config`, an absolute path or a machine value.
   - `applied_overrides` contains the launch-argument entries, with evidence `<taskPath>/task.json`.
   - A failed resolution writes no record. Diagnostics are printed, not recorded (A-05 interpretation, documented).
   - `record --input` rejects this event type.
8. **Resume.**
   - Configuration is re-resolved on every resume, including the follow-up entry.
   - Unchanged → no new record.
   - Project file or shared label changed → append a record with "configuration changed since the last resolution" and the changed sources.
   - Earlier files stay byte-identical.
   - Stop on any of:
     - invalid configuration;
     - a fixed-field conflict (the loader's section 6 diagnostic, which ends "start a new task");
     - a changed `project.id`;
     - a missing configuration file;
     - an uncommitted edit to the configuration file;
     - an edited `task.json` (B1);
     - a task outside `tasks.root`, with the exact text "record is outside tasks.root; changing tasks.root with existing records is unsupported in v1".
9. **History (C2).**
   - A bootstrap task in an unconfigured repository resumes unchanged and reports "configuration not recorded".
   - A historical task in a now-configured repository adopts configuration when it is resumed: the first record is appended with `adoptLegacy`, and the earlier period stays "configuration not recorded".
   - Old records stay readable.
   - `workflow.test.mjs` passes unchanged.
10. **Custom task root.**
    - Bind, hook capture, record, follow-up start/finish, `report` and `report --follow-up` all work for `<tasks.root>/<id>`.
    - `fingerprint` excludes exactly `<tasks.root>/` in configured repositories. The default exclusion and the hash bytes are unchanged.
    - `record` and `bind` stop when the configuration changed since the latest record, and tell the user to run resume.
11. **Summary.**
    - `start` and `resume` print a safe summary built from `resolution.effective`, never from `config`.
    - It groups settings as enforced, guidance and unmigrated, and lists profile values that are not applied.
    - It flags platform drift.
    - Runtime start output no longer prints the absolute `root`.
12. **Model provenance.**
    - For configured tasks, `configured_*` comes from the latest verified record's `configured_profiles`, or null if that record cannot be read.
    - `requested_*` is set only for values actually sent. `observed_*` is unchanged.
13. **Packaging.**
    - The allowlist gains the config modules, the defaults, the schema, a generated `package.json` and `project-context.mjs`. All of them are hashed into `source_hash`.
    - The build is deterministic, and the import and asset closure stays inside the artifact.
    - The installed artifact (temporary Claude home, artifact copied away from the source, unrelated repository) runs the full configured flow.
14. **Documentation** separates delivered behaviour from remaining work (section 8 list). AGENTS.md and CLAUDE.md stay consistent.
15. **Checks.** Scoped checks during the work, one full `npm run check` on the frozen integrated snapshot, then Linux and Windows CI on the final PR head.

## 4. Code map changes

| Location | Change |
| --- | --- |
| `plugin-runtime.mjs:17` taskPattern, `:35-42` taskAt | Bootstrap tasks keep `^docs/tasks/[a-z0-9][a-z0-9-]*$` (undated fixture ids stay valid, m5). Configured tasks use a generic safe path whose last segment is `[a-z0-9][a-z0-9-]*`; the loader enforces the dated ID and root membership. |
| `:55-68` prepare | Configured: load the project (no task); create `tasks.scratch_dir`, which must already be ignored, and write no exclude for it. Fallback `.kordrun/` (with an exclude entry) when it is unset. Keep the `.dayflow/` exclude for the store. Print `{configured, scratch_dir, store_dir}` with relative paths. |
| `:69-82` startPortable | Rewritten per section 5.1. The `:72` refusal and `forbiddenBasePaths` are removed. The remote, default branch and base come from the configuration. Output drops `root`. |
| `:87-100` bind, `:152-154` record/report/fingerprint, `:163-170` resume | Sections 5.3–5.4. `tasksRoot` is passed through. |
| `:101-127` captureHook | Generic binding path. `tasksRoot` is the binding path's parent. `configured_*` per AC 12. The hook never runs the loader. |
| `start-task.mjs` | Split into `planTask` (read-only) and `applyTask` (switch, fast-forward, verify). Add a `policy` option. Legacy `startTask`/`main` behaviour and bytes are unchanged. |
| `task-record.mjs:59-65, 69-123, 207-219, 281, 346-365` | `tasksRoot` option; `config-resolution` type; explicit no-op state branch; view row; input rejection; `main(argv, cwd, {tasksRoot})`. |
| `agent-audit.mjs:209` | `bindTask` gains a `tasksRoot` option. `STORE` and `userStoreDir` are unchanged. |
| `audit-report.mjs:23, 157-167, 494, 599, 657-677, 684` | Generic safe-path validation for bindings and snapshots. The requested task must be under `tasksRoot`. `exportSaved` and `main` gain `tasksRoot`. `--all`/`--saved` output under `.dayflow/` is unmigrated. |
| `fingerprint.mjs:14-17, 42, 49, 59-78` | An `exclude` option reaches `safePath`, `manifest`, `validateManifest`, `compareManifests` and `main`. `hashFiles` is untouched. |
| `scripts/plugin-package.mjs:11, 41-46` | Allowlist and assets added before the digest is computed (section 6). |
| `config-loader.mjs` | **Unmodified.** It ignores unknown `task.json` fields (`:928-952`), so `launch_arguments` and `configuration` need no loader change. Launch-argument verification already works. |
| Tests that must change | `plugin.test.mjs:53-59` (CRLF copy must include the new modules, the schema and `package.json`), `:94`, `:99` (old refusal texts). `config-contract.test.mjs:445` (test list) and `:457-463` (invert: the artifact now has the loader). |

## 5. Sequences

### 5.1 Start (`start <slug> --prompt-file f [--workflow] [--branch] [--base]`)

**Read-only checks (S0–S3)**

S0. `root = rootAt(cwd)`, then `requireUnmigratedHooksAbsent`.

S1. **Checkout configuration.**
- If `kordrun.config.json` exists, it must be tracked and unmodified (`git ls-files --error-unmatch`, plus the clean-tree check).
- Then run `loadConfig({repositoryRoot: root, platform: platformFromNode(process.platform)})` with no task.
- If it fails, print the diagnostics and exit. The checkout policy (remote, `default_branch`, protected branches, prefixes, `tasks.root`, scratch, `new_task.base`, `project.id`) drives base selection. With no file, the bootstrap policy applies.

S2. `planTask` checks:
- arguments valid (the `<remote>/` and `refs/` refusal is parameterized);
- `id`, generated branch and `taskPath` computed;
- tree clean;
- the task path does not exist (an untracked partial directory gets "incomplete initialization; remove it").

S3. Ensure the local excludes (`.dayflow/`, plus `.kordrun/` only as the fallback) and create the scratch directory.

**Fetch and plan (S4–S5)**

S4. `git fetch --prune <remote>`, then `git remote set-head <remote> --auto`. These touch refs only, as today.

S5. `planTask` resolves the branch mode, `baseRef` and `baseCommit` (the default base is `new_task.base`). It refuses divergence, `--base` with a reused branch, an existing auto-named branch, and a task record that already exists on the base.

**Target configuration (S6–S7)**

S6. **Presence check, read-only, done first.** Run `git ls-tree <baseCommit> -- kordrun.config.json`.
- Presence differs from the checkout → stop: "the selected base/branch [adds|removes] kordrun.config.json; start from a checkout of that commit (git switch --detach <base>) or a worktree".
- The entry is not a regular blob (mode other than 100644/100755) → stop.
- **The target tree decides the mode.** Both absent → bootstrap path (S8, then a bootstrap write in S10). Both present → configured.

S7. **Temporary worktree validation (configured only).**
1. Build the proposed `task.json` bytes: `id`, `created_at`, `workflow`, `branch`, `branch_mode`, `base_ref`, `base_commit`, `session_id: null`, `delivery`, `initial_state`, `runtime`, `runtime_artifact`, `default_branch`, `launch_arguments`, `configuration`. Serialize as `JSON.stringify(…, null, 2) + "\n"`.
2. `parent = mkdtemp(os.tmpdir()/kordrun-validate-)`. If its real path is inside `root`, stop.
3. Run `git worktree add --detach --quiet <parent>/w <baseCommit>`.
4. Write the proposed bytes to `<w>/<taskPath>/task.json`, creating directories as needed.
5. Run `loadConfig({repositoryRoot: w, platform, task: {path: taskPath, overrides: launchOverrides}})`. The temporary worktree shares refs and `info/exclude`, so the scratch-ignore and remote-HEAD checks behave as in the real tree.
6. Cleanup always runs in `finally`:
   - delete the written `task.json` and the directories this step created;
   - run `git worktree remove <w>`, without `--force`;
   - if that fails (for example a hook or filter left files), `rmSync(parent)` and run `git worktree prune`;
   - remove `parent`.
7. Every error message from this step has the temporary path replaced by `<temporary worktree>`. Raw `git worktree add` stderr is not echoed.
8. On `ok: false`: print the diagnostics and exit. The checkout is untouched.
9. On success, keep `W = {resolution, warnings}`.

Documented side effects:
- `worktree add` runs the repository's `post-checkout` hook and LFS/smudge filters.
- It costs a full checkout.
- It creates a temporary `.git/worktrees/<name>` entry until removal.

**Switch and write (S8–S11)**

S8. **Switch.** Record the original HEAD (branch name, or the commit if detached), then call `applyTask`: switch / fast-forward / create, exactly as today.

S9. **Post-switch verification, before any write.**
- `HEAD == baseCommit`, the branch matches and the tree is clean.
- No symlink along `taskPath`.
- Configured only: run `loadConfig({repositoryRoot: root, platform})` (project layer only, because `task.json` does not exist yet). It must be `ok`, and its `shared` and `project` source hashes must equal those in `W.resolution`.
- On any failure, print the section 5.2 output and exit. No task files are written and nothing is rewound.

S10. **Write.**
- Configured: `initializeTask` creates the task directory exclusively, then writes `prompts/001.md`, then `config/001-resolution.json` (`W`), then `records/000001.json` (`config-resolution`, phase `start`), then the generated views, and finally `task.json` (the S7 bytes) as the commit point.
- Bootstrap (runtime path): `prompts/001.md`, then the handwritten `status.md`, then `task.json` last.
- If any write fails: remove the files and directories this run created, then print the section 5.2 output.

S11. Print `{branch, taskPath, sessionId, workflow, branchMode, configuration: <summary>}` (section 5.5).

### 5.2 Exact failure output after a switch (no automatic rewind)

```
Startup stopped after switching: <reason>. No task files were written.
<diagnostic messages, one per line>
Current state: branch <b> at <short HEAD>; previously <orig branch | detached <short commit>>.
Nothing was rewound automatically. To return manually:
  git switch <orig>                       (or: git switch --detach <origCommit>)
  [new]             git branch -d <b>     (if git reports it unmerged: git update-ref -d refs/heads/<b> <baseCommit>)
  [existing-remote] git branch -d <b>
  [existing-local, fast-forwarded from <localCommit>, after switching away; optional]
                    git update-ref refs/heads/<b> <baseCommit> <localCommit>
```

- If the reused branch was already checked out (no switch happened), no rewind command is offered. Instead: "branch <b> was fast-forwarded from <localCommit> to <baseCommit>; fast-forward only, no commits lost."
- The commands always switch away first, so they never move the ref of a checked-out branch. Every ref change is conditional.

### 5.3 Resume (`resume <task-dir> [--workflow]`; follow-up enters here)

R1. **Arguments.** `parseArgs` stays strict, so `--base` and `--branch` are rejected (L-03).

R2. **Task identity.** Validate the path (bootstrap pattern, or the generic pattern for configured tasks). Read `task.json` (64 KiB limit). Check `id` against the directory name, `runtime`, `workflow`, and that the current branch equals `task.branch` (otherwise refuse, L-03).

R3. **Configured or not.** The task is configured if `task.configuration.mode === "configured"` or any `config-resolution` record exists.

R4. **Configured task.**
1. No file → stop: "task was initialized with configuration; kordrun.config.json is missing on <branch>; restore the committed file. A configured task never resumes unconfigured."
2. File untracked or modified → stop: "commit or restore kordrun.config.json; resolutions record committed configuration only" (m9).
3. Run `loadConfig` with `task: {path, overrides: launchOverrides(task.launch_arguments)}`. If it fails, stop with the diagnostics. These include the L-04 text (`task.outside-root`) and the fixed-field `cross.*` diagnostics.
4. Run `readTaskRecords` with the configured `tasksRoot` (integrity check). Then:
   - marker present but no `config-resolution` record → "initialization incomplete";
   - **B1:** the current task-layer `task.json` hash, or `effective.task` (`workflow`, `branch`, `base`, `branch_mode`), differs from the **first** `config-resolution` record → stop: "task.json is immutable; restore it from git";
   - `project_id` differs from `task.configuration.project_id` or from the latest record → stop: "task identity (project.id, task ID) is fixed; restore project.id or start a new task".
5. Compute `changedSources(latest, current)` over the project file and the shared label only.
   - Nothing changed → summary says "unchanged since record N".
   - Otherwise → `appendConfigResolution(phase: "resume", note: "configuration changed since the last resolution")`.
   - The platform differs from the latest record → the summary says "platform differs from the recorded resolution (recorded X, current Y)". This does not append a record.

R5. **Bootstrap task, no file.** Today's checks plus `readTaskRecords`. Output gains `configuration: "configuration not recorded"`.

R6. **Bootstrap task in a now-configured repository (C2).**
- Apply R4 steps 2–3, using launch overrides only if `launch_arguments` exists. A historical `docs/tasks/<id>` task with a different `tasks.root` stops with the L-04 text.
- On success: `appendConfigResolution(phase: "resume", note: "configuration adopted at this resume; earlier configuration not recorded", changed_sources: [], adoptLegacy: true)`. Handwritten views are backed up to `records/legacy/`.
- If `launch_arguments` is absent, the summary says "launch arguments not recorded; --base/reuse consistency not verifiable".
- From then on the task is configured. Its B1 reference is this first record.

### 5.4 Bind, record, report, fingerprint, hook

- **`bind` and `record` (configured task).**
  - Run R2, then R4 steps 1–4. No record is appended.
  - Then require that the project and shared source hashes equal the latest record. Otherwise stop: "configuration changed since the last resolution; run runtime resume <task> first".
  - Pass `tasksRoot` to `bindTask` and to task-record `main`.
  - Bootstrap tasks behave as today.
- **`report`.** In a configured repository the project load must succeed and the task must be under `tasks.root`. No change requirement. Pass `tasksRoot`.
- **`fingerprint`.** In a configured repository, run a project-level load (failure stops) and use `exclude = tasks.root`. Otherwise use `docs/tasks`. Manifests created under different exclusions are not comparable (documented).
- **`hook`.** Bootstrap tasks use frontmatter, as today. For configured tasks, `latestConfigResolution` reads the records directory listing, takes the last `config-resolution` record, verifies only that record's evidence hash, and reads `configured_profiles[role]`. Any error gives null. The hook stays fail-soft.

### 5.5 Coordinator summary (`configuration` member, built from `resolution.effective`)

- **Status:** `status` (`recorded`, `unchanged`, `appended`, `adopted` or `configuration not recorded`), `project_id`, the record and evidence paths, `changed_sources`, `warnings` (messages) and the notes (platform drift, launch arguments not recorded).
- **`enforced`:** remote, `default_branch`, `protected_branches`, `new_task_base`, `branch_prefixes`, `tasks_root`, `scratch_dir`.
- **`guidance`:** follow these on top of project instructions. They never relax a shared gate, and the runtime does not enforce them: `commands` (IDs, argv, cwd; never executed), `verification.rules`, `ci.required_checks`, `manual_acceptance`, `docs`, `concurrency`, `delivery_mode`.
- **`profiles`:** per role, every configured `model`, `effort` or `max_turns` that differs from the installed agent definition (read from `<pluginRoot>/agents/<role>.md`): `{role, field, configured, installed, status: "not applied; installed value used"}`. The coordinator records `requested_*` only for values it actually sends.
- **`unmigrated`:** machine-local inputs (A-03 deferred); the `.dayflow/agent-audit` store and `DAYFLOW_*` names; user-instruction overrides; the legacy start-task CLI; validator profiles; CI readiness; shell rendering.

## 6. Record schema, interfaces and packaging

**Stored event** (record `schema_version` 1 envelope):

```json
{ "type": "config-resolution", "phase": "start" | "resume",
  "project_id": "<id>", "task_id": "<id>",
  "changed_sources": ["kordrun.config.json" | "shared"],
  "note": null | "<text>",
  "resolution_path": "config/NNN-resolution.json" }
```

- `resolution_path` must match `^config/[0-9]{3}-resolution\.json$`, where NNN is the record's ordinal among `config-resolution` records.
- Evidence is the existing `{path, algorithm, sha256}`.
- On read, the parsed evidence must satisfy `resolution.task_id` = `event.task_id` = the directory id, and `resolution.project_id` = `event.project_id`.

**Evidence file:** `{"schema_version":1,"kind":"kordrun-config-resolution","resolution":…,"warnings":[…]}`, serialized with 2-space indentation, written once with `wx`.

**Settled interfaces (frozen before parallel work):**

`task-record.mjs`
- `readTaskRecords(root, taskPath, {tasksRoot='docs/tasks'})`
- `recordTask(root, taskPath, input, {adoptLegacy, tasksRoot})`
- `renderTask(root, taskPath, {adoptLegacy, tasksRoot})`
- `readFollowUp(root, taskPath, id, {tasksRoot})`
- `main(argv, cwd, {tasksRoot}={})`
- `initializeTask(root, taskPath, {taskBytes, prompt, resolution, warnings, tasksRoot})` → `{record, evidencePath}`. Writes `task.json` last and cleans up only its own files on failure.
- `appendConfigResolution(root, taskPath, {phase, resolution, warnings, changedSources, note, adoptLegacy, tasksRoot})`
- `configResolutions(root, taskPath, {tasksRoot})` → `[{sequence, recorded_at, event, resolution, warnings}]`, fully verified.
- `latestConfigResolution(root, taskPath, {tasksRoot})` → verifies only the latest record's evidence.
- `normalize` has separate input and stored modes. Input mode rejects the type: "Configuration evidence is written only by the runtime."
- `stateFor` has an explicit `config-resolution` branch that changes no worker, follow-up or delivery state and never throws "Join active dispatches".
- Views:
  - Ledger row: `config-resolution | — | <phase> / project <id> / changed: <labels|none>`, with links.
  - Status gains a `Configuration:` line only when such records exist.
  - When `config-resolution` is the only event type: Stage "Initialized; configuration recorded", Next "Begin the workflow from prompts/001.md."
  - Otherwise the existing logic. Views of tasks without these records are unchanged.

`agent-audit.mjs`
- `bindTask(root, taskPath, sessionId, {tasksRoot='docs/tasks'})`

`audit-report.mjs`
- `aggregate(events, bindings, {taskPath, now, tasksRoot})`
- `exportReport(root, taskPath, {…, tasksRoot})`
- `exportSaved(root, {now, tasksRoot})`
- `aggregateSaved` (generic path validation)
- `main(argv, root, {tasksRoot}={})`

`fingerprint.mjs`
- `safePath(value, exclude)`
- `manifest(cwd, {exclude='docs/tasks'})`
- `fingerprint(cwd, opts)`
- `validateManifest(v, {exclude})`
- `compareManifests(a, b, {exclude})`
- `main(argv, cwd, {exclude})`

`start-task.mjs`
- `planTask(options)` → plan; `applyTask(plan)`.
- Options: `policy: {remote, tasksRoot, prefixes, protectedBranches, defaultBranch}`; `launchArguments` (written only when `runtime` is set); `writeOrder: 'legacy' | 'task-json-last'`.
- `startTask` composes these with legacy defaults.

`project-context.mjs` (new; the only runtime caller of `loadConfig`)
- `detectConfig(root)` → `{present, tracked, modified}`
- `loadProject(root, {task})`
- `policyFrom(result | null)`
- `launchOverrides(taskPath, launchArguments)`
- `validateInWorktree(root, baseCommit, taskPath, taskBytes, overrides)` → result, with guaranteed cleanup and a scrubbed temporary path
- `changedSources(prev, next)`
- `summary({resolution, warnings, latest, installedProfiles, notes})`
- `failureOutput(state)` (section 5.2 text)
- Uses `platformFromNode(process.platform)`.

**Packaging**
- Add to the artifact:
  - `tools/workflow/{config-loader,config-schema,config-json,project-context}.mjs`
  - `tools/workflow/config-defaults.v1.json`
  - `docs/workflow-config/project-config.v1.schema.json`
  - a generated `package.json` holding only `{"name":"kordrun","version":<source package.json version>,"private":true}`, with no `type` field because every module is `.mjs`.
- All of these go into `contents` before the digest. The build throws on a name collision.
- The loader then finds its assets through its existing relative URLs, and `shared:<version>` and the defaults hash match a run from source.

## 7. Ownership (at most 3 active agents)

| Worker | Owns |
| --- | --- |
| I1 implementer | `tools/workflow/plugin-runtime.mjs`, `tools/workflow/start-task.mjs`, new `tools/workflow/project-context.mjs` |
| I2 implementer | `tools/workflow/task-record.mjs`, `audit-report.mjs`, `agent-audit.mjs`, `fingerprint.mjs`, `scripts/plugin-package.mjs` |
| T1 test writer | new `tests/config-runtime.test.mjs`, new `tests/runtime-fixtures.mjs`, `tests/plugin.test.mjs`, `tests/config-contract.test.mjs`, the `scripts.test` line in `package.json` |
| Docs, after the writers join | `plugin/docs/WORKFLOW.md` (`:3-6` status, `:23` task-path entry, `:44` `.kordrun/prompt.md` → scratch from `prepare`, configuration summary, Q2 dispatch rule); `plugin/docs/FOLLOW_UP.md:8, :14`; `plugin/docs/AUDIT.md:10-12, :118, :137-141, :202-203` (paths relative to `tasks.root`, scratch from `prepare`); `plugin/skills/{task,bug,follow-up}/SKILL.md` (`argument-hint` lines, scratch, summary); `plugin/README.md`; `docs/CONFIG_LOADER.md` (status, consumers, remove the stale-text limitation, Not delivered); `docs/WORKFLOW_CONFIG_CONTRACT.md` (status, §1 :19, §13 progress, §15 decisions: worktree validation, `task.json` immutability, A-05 printed-not-recorded, C2 adoption, A-03 deferral); `docs/workflow-config/VALIDATION_CASES.md` §18 (coverage and deviations: L-03 to L-06, A-01/A-05/A-06 record writing, AT-06 part, A-03 deferred); `docs/WORKFLOW_AUDIT_RECORDS.md`; `docs/WORKFLOW_PLATFORM_ROADMAP.md` (status, step 5); `docs/USER_WORKFLOWS.md:84-93`; `README.md:41`; `AGENTS.md:43-44` and `CLAUDE.md:12-13`, updated together |

- I1 codes against I2's frozen interfaces.
- Writers do not run shared checks at the same time.
- Nobody edits `config-loader.mjs`, `workflow.test.mjs` or the schema.

## 8. Verification

**Fixtures.** Isolated temporary repositories: cloned with `-o upstream`; default branch `trunk`; `tasks.root: work/audit`; `scratch_dir: .scratch`, ignored; prefixes `feature/` and `fix/`; `protected_branches: [release]`; `DAYFLOW_REQUIRE_OVERRIDES=1`.

| ID | Case |
| --- | --- |
| RT-01 | Feature start: branch name, base `upstream/trunk`, task path, `launch_arguments` and marker, record 1 with verified evidence, `task.json` written last (mtime order or no `task.json` while records exist mid-initialization is not testable, so assert the final shape), scratch reported, no `.kordrun`, generated status. |
| RT-02 | Bug start uses `fix/`. `--workflow bug --branch bug/x` → `cross.bug-prefix` from the worktree step, checkout untouched. |
| RT-03 | Branch reuse: local, remote-only, fast-forward; refusals for `--base` with reuse, divergence and an occupied worktree. |
| RT-04 | Refusals of `release`, `trunk`, `main`, `upstream/x`. Nothing mutated. |
| RT-05 | Invalid configuration (syntax, schema, scratch not ignored): `prepare` and `start` print formatted diagnostics. Exclude file, refs and tree unchanged. No bootstrap fallback. |
| RT-06 | An untracked or modified configuration file is refused (m9). |
| RT-07 | **(a/b)** Presence mismatch in either direction: refused before any worktree; `git worktree list` shows only the main worktree. **(c)** Compatible content difference: accepted, and the evidence's project hash equals the target blob's hash. **(d)** Target configuration invalid, or changes `tasks.root` or a prefix: refused from the worktree; HEAD, branch refs and tree unchanged; no new branch; no task directory; worktree and temporary directory removed; the temporary path absent from stdout and stderr. |
| RT-08 | A `post-checkout` hook that creates an untracked file: (i) the temporary worktree is still removed through the prune fallback; (ii) after the real switch the clean-tree check fails, no task files are written, and the section 5.2 text is printed with the correct mode-specific commands. (iii) When the reused branch was already checked out, the text says "no commits lost" and offers no rewind. |
| RT-09 | Initialization incomplete: a partial directory without `task.json`, and a configured `task.json` without a record, are both refused. |
| RT-10 | Unchanged resume appends nothing; files byte-identical. |
| RT-11 | A committed valid configuration change appends a record with the diagnostic and changed sources; earlier files byte-identical. An uncommitted edit is refused (m9). |
| RT-12 | Invalid or removed configuration stops resume; nothing appended. |
| RT-13 | Fixed identity: bug-prefix change, task branch added to `protected_branches`, `project.id` change; an inconsistent `launch_arguments` edit (`task.evidence-mismatch`); **a consistent `task.json` edit** (B1) → "task.json is immutable". |
| RT-14 | A `tasks.root` move gives the exact L-04 text. |
| RT-15 | Follow-up in the custom root: resume, bind, start/finish recorded. `record` and `bind` refused after a configuration change until resume. |
| RT-16 | Launch arguments recorded raw, and the `applied_overrides` entries are present. A start with default arguments records nulls and no entries. |
| RT-17 | Redaction canary over the task directory and the `start`, `resume` and `prepare` output: no absolute root, home path, temporary path or canary `DAYFLOW_AUDIT_HOME` value. A credential-shaped configuration string appears as `<redacted>`, and the warnings are in the evidence (M3). |
| RT-18 | C2: a bootstrap task with handwritten `status.md` adopts configuration with a `records/legacy` backup and the note; afterwards configuration removal fails; a `docs/tasks` task with another root gives L-04; missing launch arguments are reported "not recorded". Unconfigured resume reports "configuration not recorded". Old fixture records stay readable. |
| RT-19 | Custom root: bind, hook, dispatch/result, `report`, `report --follow-up`. `fingerprint --manifest` excludes `work/audit/` and includes a plain `docs/tasks/x` file (m2). Compare exits 0 after an audit-only change and 1 after a source change. |
| RT-20 | Installed artifact: build, install into a temporary home, copy elsewhere. Static check that imports and asset URLs resolve inside the artifact. Full CLI flow from an unrelated configured repository. `shared_defaults.sha256` equals the source defaults. Invalid configuration refused. |
| RT-21 | Existing bootstrap plugin tests pass with the updated texts; `launch_arguments` present; runtime start output has no `root`. |
| RT-22 | L-03: resume with `--base` or `--branch` rejected; resume on a different branch refused (m6). |
| RT-23 | M5: a resume append during an active dispatch, and after a published delivery, leaves Stage and delivery state unchanged; the later result is accepted. `record --input` with a `config-resolution` event is rejected. |
| RT-24 | Profiles: the project sets planner model `sonnet` → the summary lists "not applied; installed value used"; the hook's `configured_model` is `sonnet` from the record; `requested_*` is null when nothing was sent. A tampered latest evidence file gives null. |
| RT-25 | `summary` unit test: platform drift note; changed sources limited to the project file and the shared label. |

**Also:**
- `config-contract.test.mjs`: invert AC-17/D-a (the artifact has the loader, defaults, schema and `package.json`, but still no `kordrun.config.json` and no `docs/tasks`) and update the test list.
- A-03 is a named deferral.

**Scoped commands** (one runner per stable snapshot):

```
node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs
node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tests/config-loader.test.mjs
node --test tests/package.test.mjs        # only if the packaging or files list changes
```

**Full suite:** one `npm run check` after the writers join, on the snapshot captured with `runtime fingerprint --manifest`. Prose-only deltas reuse it through a manifest comparison. Then the required Linux and Windows CI checks on the final PR head. Symlink cases skip on `EPERM`.

## 9. Residual risks

- **Cost of the temporary worktree.** A full checkout, LFS/smudge filters and user `post-checkout` hooks may be slow or have effects outside the repository. This is documented, not suppressed, because changing hook behaviour would be a hidden policy change.
- **Concurrent changes between validation and the switch.** The commit is pinned and the post-switch checks catch tree differences. A change in ignored files between the two steps is only partly detected, through the real-tree project re-resolution.
- **Windows behaviour.** `git worktree remove` and the prune fallback on Windows (file locks) need confirmation on Windows CI.
- **Model selection.** I have not checked whether the Agent tool accepts configured model names. Unapplied values are made visible, never silently ignored.
- **Plugin upgrades.** An upgrade that changes the version label appends a record by design (shared label change).
- **Stale schema title.** The schema title still says "consumers not migrated" (AC-20 pin). The docs carry the status instead.

No new material questions.

Relevant files:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\clarifications.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\decisions.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\agents\003-critic-resume-result.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\agent-audit.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\fingerprint.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\config-contract.test.mjs
