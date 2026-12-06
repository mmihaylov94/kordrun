Actual result of D007 (W-planner revision 3), as returned in the completion notification. The harness
noted that it neutralized control tags (`<` shown as an entity in places; restored to `<` here for
readability, no other change). Usage reported: 6 tool uses, 263090 ms.

---

# Revision 3: step 5 generalization closeout (after critique)

This revision covers every critique finding as dispositioned in D-03 (`decisions.md`) and applies D-01: there is no separate Dayflow task record. Sections of the final plan (`agents/004-planner-finalize-result.md`) not mentioned here are unchanged. Where I have not verified something, it says "unverified".

## 1. Store discovery, conflicts and the machine-local module (M1, M2, M3, Minor 1–3)

### Project store
One rule, shared by the hook and the runtime. It uses no loader and reads no configuration.

The project store is always one of exactly two directories under the git top level:

| Store | Directory | Status |
|---|---|---|
| Legacy | `.dayflow/agent-audit` | used while it exists |
| Canonical | `.kordrun/agent-audit` | used otherwise; created on demand by `bind` |

- **The rule:**
  - Both directories exist: throw `ERR_KORDRUN_STORE_CONFLICT`.
  - Only the legacy one exists: use it.
  - A store path that is a link is refused, as `safe()` already does.
- **What this replaces:** the draft's "`<tasks.scratch_dir>/agent-audit`" is dropped. Dayflow, and this repository if `.dayflow/agent-audit` exists here (unverified), stay on the legacy store per C2.
- **`prepare` change:** it always excludes both `/.kordrun/` and `/.dayflow/`. In configured mode today it excludes only `/.dayflow/` (`plugin-runtime.mjs:141`).
- **Reports** go under `<store>/reports`.

### `agent-audit.mjs` signatures (owner B)
`storeDir` is repository-relative. When it is omitted, `projectStoreDir(root).dir` is used.

```js
export const LEGACY_PROJECT_STORE = '.dayflow/agent-audit';
export const PROJECT_STORE = '.kordrun/agent-audit';
export function projectStoreDir(root) // → { dir, label: 'legacy' | 'canonical' }; throws ERR_KORDRUN_STORE_CONFLICT
export function writeEvent(root, event, { storeDir } = {})
export function readEvents(root, { storeDir } = {})
export function readBindings(root, { storeDir } = {})
export function bindTask(root, taskPath, sessionId, { tasksRoot, storeDir } = {})
export async function startServer({ root, storeDir, port, sink, health, control })
export function userStoreDir(env = process.env, { platform, home, machineFile } = {}) // → absolute dir | null; throws coded errors
```

### How the hook finds bindings
`captureHook` (owner A):
1. Runs `projectStoreDir(root)` and then `readBindings(root, { storeDir })`.
2. **Runtime task** (a binding whose `task.json` has `runtime === RUNTIME`): today's path.
3. **Legacy task** (a binding whose task path matches `docs/tasks/<id>` or the generic task path, with a regular `task.json` of at most 64 KiB and no runtime marker): it does not call `taskAt` and does not look up `configured_*` in the records. The event comes from `normalizeHook`, which keeps `configured_*` from `.claude/agents/<type>.md` (M4). It is written exactly as the legacy hook writes it.
4. No binding: returns `false`. Losing events before `bind` is a documented gap (D-03 M4).

### Conflict propagation (M2)
- `existingStore()` and `projectStoreDir()` let any error whose code is `ERR_KORDRUN_STORE_CONFLICT`, `ERR_KORDRUN_STORE_SPLIT` or `ERR_KORDRUN_MACHINE_INVALID` propagate. Nothing is written.
- Only uncoded `openStore` failures keep the current fallback to the checkout store.
- `main hook` prints its existing stderr line (`:543`).

### User store resolution, `userStoreDir`, through `machine-local.mjs`
Tiers, highest first:
1. **Flag.** Collector CLI only (`--data-dir`).
2. **Environment.** `KORDRUN_AUDIT_HOME`, then `DAYFLOW_AUDIT_HOME`. An empty value counts as unset.
   - A relative value: error `machine.not-absolute`.
   - Both set, equal by path key: use the value, with a warning naming both variables.
   - Both set, different: `machine.env-conflict`.
3. **Machine file.** `audit_data_dir`.
4. **Default (C2):**
   - Legacy default (`%LOCALAPPDATA%\Dayflow\agent-audit`, `$XDG_DATA_HOME/dayflow/agent-audit`) and Kordrun default (`…\Kordrun\agent-audit`, `…/kordrun/agent-audit`) both exist: `ERR_KORDRUN_STORE_CONFLICT`.
   - Only the legacy default exists: use it.
   - Otherwise: use the Kordrun default.

**Test guard (Minor 1).** `KORDRUN_REQUIRE_OVERRIDES === '1' || DAYFLOW_REQUIRE_OVERRIDES === '1'` (logical OR). Under the guard only the flag and environment tiers count, plus the machine file when `KORDRUN_MACHINE_FILE` is set explicitly. Otherwise the result is `null`.

**Split guard (M3).** After resolving:
1. Compute the legacy resolution: `DAYFLOW_AUDIT_HOME` if set and absolute; otherwise the legacy default; otherwise `null` under the guard.
2. If that directory exists and differs by path key from the resolved directory, throw `ERR_KORDRUN_STORE_SPLIT`.
3. The message names the winning source label and `env:DAYFLOW_AUDIT_HOME` or `default`. It never includes values.

### Collector (owner B)
- `hookDataDir(env)` returns `userStoreDir(env)`, or `{ error: code }`.
- `hookMismatch` and the messages at `collector.mjs:641-643` and `:757-758` name `KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME`.
- `install` refuses on mismatch or on any coded error.
- `install` also refuses when a legacy-named scheduled task exists, checked through `candidateTaskNames` with an injected scheduler. No real `schtasks` call runs in tests (Minor 3).
- Health detection accepts both `dayflow-agent-audit` and `kordrun-agent-audit`.
- `DAYFLOW_CLAUDE_BIN` maps as the legacy name for the Claude executable.

### `tools/workflow/machine-local.mjs` (new; imports only `node:*` and `config-json.mjs`, never the loader)

```js
export const POINTERS = ['/machine/audit_data_dir', '/machine/collector_install_dir', '/machine/claude_executable'];
export const ENV_NAMES = {
  '/machine/audit_data_dir': ['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME'],
  '/machine/collector_install_dir': ['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME'],
  '/machine/claude_executable': ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN'],
};
export function requireOverridesGuard(env) // → boolean (OR)
export function machineFileLocation({ platform, env, home })
  // → KORDRUN_MACHINE_FILE (absolute) | %APPDATA%\Kordrun\machine.json | $XDG_CONFIG_HOME/kordrun/machine.json (default ~/.config/kordrun/machine.json)
export function readMachineFile(path, { repositoryRoot } = {})
  // → { present, entries: [{ pointer, value }], diagnostics }
  // strict: schema_version 1; keys audit_data_dir | collector_install_dir | claude_executable; absolute native paths; no ~;
  // null, duplicates and unknown keys are errors; a file inside repositoryRoot is machine.file-in-repository
export function resolveMachineLocal({ platform, env, home, flags = {}, repositoryRoot, defaults = {} })
  // → { values: { [pointer]: string | null }, sources: { [pointer]: label }, diagnostics, warnings,
  //     loaderInput: { flags, env, file: { entries }, defaults } }
export function resolveAuditDataDir({ platform, env, home, flags }) // → { dir | null, source, legacy: { dir, source, exists } }; throws coded
```

- **Labels:** `flag:--data-dir`, `env:KORDRUN_AUDIT_HOME`, `env:DAYFLOW_AUDIT_HOME`, `machine-local-file`, `default`.
- **Machine diagnostic codes:** `machine.malformed`, `machine.not-absolute`, `machine.duplicate`, `machine.unknown-key`, `machine.file-in-repository`, `machine.layer-forbidden`, `machine.env-conflict`.
- **Thrown errors** carry `.code` and `.diagnostics`.
- **Loader:** `config-loader.mjs` `ENVS` and the source order use the same names and conflict rule (B; shared test vectors).
- **Runtime:** `project-context.loadProject` passes `loaderInput` (A), so `config-resolution` records A-03 labels with `<redacted>` values.

## 2. Ownership (M7) and pinned interfaces

| Phase | Owner | Files |
|---|---|---|
| P1 | **A** | `start-task.mjs`, `validate.mjs`, `task-record.mjs`, `project-context.mjs`, `plugin-runtime.mjs`, `delivery.mjs`, `ci-readiness.mjs`, new `ci-inventory.mjs`, `verification.mjs`, `dispatch-profile.mjs` (expected unchanged), all of `plugin/**` (`hooks/hooks.json`, expected unchanged; the plugin manifest; every `plugin/skills/*/SKILL.md` including task, bug, test, commit and ci; `plugin/docs/*`), existing tests `plugin`, `config-runtime`, `verification`, `delivery-context`, `ci-readiness`, `dispatch-profile`, `profile-record`, `profile-report`, `command-render`, `outcome-record` |
| P1 | **B** | new `machine-local.mjs`, `config-loader.mjs` (including any loader change the override work needs; A asks B, none expected because the quote check is in the runtime), `config-json.mjs` (if needed), `agent-audit.mjs`, `audit-store.mjs`, `audit-report.mjs`, `collector.mjs`, `collector-windows.mjs`, `claude-settings.mjs`, `tools/workflow/{agent-audit,collector,collector-lifecycle}.test.mjs`, `tests/config-loader.test.mjs`, `package.json`, the pack/artifact build script (path unverified; B finds it), `tests/package.test.mjs`. B adds both `tools/workflow/machine-local.mjs` and `tools/workflow/ci-inventory.mjs` to the inclusion list |
| P1 | **T** | new `tests/{legacy-cli,validator-profiles,override-runtime,ci-inventory,machine-local,rename-compat,legacy-capture,dayflow-equality,dayflow-live}.test.mjs` and new fixture files only |
| P1b | **D** (B's slot after B finishes) | Dayflow worktree: `kordrun.config.json`, `.claude/settings.json`, `tools/workflow/validate.mjs` (also exports `PROFILES`), `tools/workflow/workflow.test.mjs` (legacy-hook rejection; profiles equal the active config, Minor 8), `agent-audit.test.mjs` only if it fails, `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/CLAUDE_WORKFLOW.md`, `docs/AGENT_AUDIT.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `docs/WORKFLOW_CONFIG_CONTRACT.md` (status note) |
| J1 | **A** | every Kordrun file, including B's and T's files (shared-test updates caused by the rename, such as `store_dir`). B's slot is running D |
| Docs (after J2) | docs-updater | only unpackaged files: `docs/**` except packaged files (the schema `docs/workflow-config/project-config.v1.schema.json` and anything else in the J2 manifest), `README.md`, `AGENTS.md`, `CLAUDE.md` |

### Pinned interfaces (the test writer codes against these)

**`runtime override <task-dir> --input <file>`**
- **Input:** `{pointer, value, evidence_path, quote}`. `quote` is 1–2000 characters and must occur verbatim in the evidence file after CRLF→LF normalization.
- **Output:** `{kind:'kordrun-override', schema_version:1, ok, override_id, record, resolution_record, applied_overrides, superseded_overrides, blocked_roles:[{role, cap, installed_max_turns}], diagnostics}`. `blocked_roles` covers Minor 5.
- **Exit codes:**

  | Exit | Meaning |
  |---|---|
  | 0 | recorded |
  | 1 | rejected by the loader (diagnostics are loader messages) |
  | 2 | invalid input: `usage`, `override-input`, `override-quote-not-found`, `override-evidence-path` |
  | 3 | `kordrun-precondition`: `not-configured`, `task-invalid`, `task-branch-mismatch`, `config-not-adopted`, `config-changed-unresolved`, `config-invalid`, `override-evidence-changed` |

**Records**
- **`task-override`:** `{type:'task-override', override_id:/^O\d{3}$/, pointer, value, source:'user-instruction', evidence_path, quote_sha256, supersedes: id|null}`. `supersedes` is the latest earlier entry with the same pointer. The record's `evidence` field hashes the instruction file. It is written in stored mode only; `record --input` rejects it with "Task overrides are written only by the runtime." (exit 1).
- **`config-resolution`:** `phase` is one of `start|resume|override`. `CONFIG_SOURCES` gains `task-overrides`.
- **`resume` summary:** adds `overrides:{applied, superseded}`. A changed evidence hash is a precondition.

**Recorder concurrency** (configured tasks; new events only, never on replay)
- A `new`, `replacement` or `resume` dispatch is refused when the active dispatches would exceed `concurrency.max_active_agents`, or the active roles matching `/(^|:)implementer$/` would exceed `max_implementers`.
- Messages: `concurrency cap: <n> active agents exceed max_active_agents <m>`, and the same form for implementers. Exit 1.

**`delivery-context`**
- Always includes `delivery_mode: 'pull-request' | 'local-commit'`.
- In local-commit mode: `argv: {}` and `note: 'committed locally; CI not run; not ready'`.

**Local-commit in the recorder and `ci-readiness`**
- **Recorder:** in local-commit mode only the `local-complete` delivery state is accepted. Anything else is refused with `local-commit task: only local-complete delivery is allowed`.
- **`ci-readiness`:** in local-commit mode returns `blocked` with reason code `local-commit` and the same note, without reading the bundle (exit 1).

**Legacy `start-task.mjs`, configured repository**
- Hands off to `startPortable` (dynamic import). Flags are unchanged.
- **stdout:** `Task: <path>`, `Branch: <b>`, `Workflow: <w>`, `Configuration: recorded (<record path>)`.
- **Launch:** `[claudeExecutable, '--session-id', id, '/kordrun:task <path>' | '/kordrun:bug <path>']` with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. `claudeExecutable` comes from `/machine/claude_executable`, otherwise `claude.exe` (Windows) or `claude`.
- **Failures:** invalid, uncommitted or legacy-hook configurations go to stderr with exit 1 and change nothing.
- **Unconfigured:** byte-identical to today.
- **API:** `launchSpec(taskPath, sessionId, platform, env, workflow, { configured = false, claudeExecutable } = {})`.

**`validate.mjs`**
- **API:** `validate(root, { definitionsRoot, profiles, prefix = 'dayflow-' })` and `validatorProfiles(root) → {role:{model, effort, max_turns}}`. The profiles are the loader's effective profiles when a root config exists, otherwise the shared defaults.
- **New error:** `<path>: maxTurns exceeds configured max_turns <n>`.
- **CLI:** output and exit code unchanged in Kordrun. With an invalid root config: exit 1, first line `kordrun.config.json is invalid; validator profiles unavailable.`, then the diagnostics.

**`ci-readiness` bundle**
- `decisions[]` replaces `inventory`.
- A bundle that still has `inventory` is exit 2, code `bundle-inventory-replaced`.

## 3. CI inventory facts and decisions (M9)

`deriveInventory(git, head) → { kind:'kordrun-ci-inventory', head, workflows:[…] }`. It reads `git ls-tree <head> .github/workflows/` (top-level `*.yml` and `*.yaml`) and each file through `git show <head>:<path>`.

Each workflow entry:

```json
{ "file", "blob_sha",
  "name": { "status": "literal|absent|undeterminable", "value" },
  "triggers": { "status": "derived|undeterminable", "events": [],
                "pull_request": { "branches", "types", "paths_filtered": bool } | null },
  "applicability": { "status": "derived|undeterminable", "applicable": bool|null, "reason_code" },
  "jobs": [{ "key", "status": "derived|undeterminable", "check_names": [], "reason_code" }] }
```

**Applicability is derived only when all of these hold:**
- `pull_request` is in `on`;
- `branches` is absent, or is a literal list containing the default branch, with no glob characters;
- `branches-ignore`, `paths` and `paths-ignore` are absent;
- `types` is absent or contains `synchronize`.

A workflow with no PR or push event is `applicable: false`. `push` with no literal branch filter is undeterminable.

**Job check names are derived when:**
- the `name` is literal, or the job key is used when there is no `name`;
- there is no job-level `if:` and no `uses:`.

**Literal matrix expansion:**
- `strategy.matrix` is either a block map of keys with literal scalar lists (cartesian product), or `include`-only with a list of literal scalar maps. Both cannot be combined.
- It must have no `exclude`, no `fromJSON`, and no `${{` in any value.
- The `name` template may contain only `${{ matrix.<key> }}` substitutions (whitespace allowed), and each key must exist in every combination.
- A matrix job without a `name` is undeterminable.

**Scanner subset.** Anything outside the following makes the fact `undeterminable`: spaces only, no tabs, no anchors or aliases, a single document, flow lists only of scalars, block scalars skipped by indentation, comments removed outside quotes.

**Expected results:**
- Dayflow `android-ci.yml`: derived as "Android checks".
- Dayflow `workflow-tools.yml`: derived as "Workflow tooling checks (Linux)" and "Workflow tooling checks (Windows)". The `include` list form is assumed from the survey line numbers (unverified).
- Kordrun's own workflows: shape unverified; a fixture is taken from the real file.

**Decisions.** `{file, fact:'applicability'|'job:<key>', applicable?, expected_checks?, reason}`, allowed only for undeterminable facts. Each one is echoed in the output and evidence.

| Exit 2 code | Cause |
|---|---|
| `decision-for-derived-fact` | a decision for a derived fact |
| `decision-unknown-file` | a decision for an unknown file |
| `decision-duplicate` | a duplicate decision |

A missing decision, or an unreadable file or blob, makes the result `unverified` (`inventory-undeterminable` or `inventory-unreadable`). Run dispositions and exclusions are unchanged from contract §15.

## 4. Dayflow live-run procedure (B1, B2, M5, M6, M8)

**Before the runs:**
- The J2 archive SHA-256 and per-file manifest are fixed.
- `P` = the Dayflow PR commit. Real Dayflow refs are recorded with a hash of `git -C dayflow-kordrun-config for-each-ref` and `worktree list`.
- The real store is never written; it is searched only for this run's session and task IDs.

**Clone** (one per run; one for the CLI flow and one for the Claude session):
1. `git clone --no-local <dayflow-kordrun-config> <T>/dayflow-cli`.
2. `git remote set-url origin https://github.com/mmihaylov94/dayflow.git` and set `--push` to the same URL.
3. Set `core.hooksPath` to `<T>/hooks`, which contains a `pre-push` that runs `exit 1`.
4. Check out `P` on the PR branch name.

**Environment** (process environment; key names recorded only):

| Key | Value |
|---|---|
| `KORDRUN_AUDIT_HOME`, `DAYFLOW_AUDIT_HOME` | `<T>/audit` |
| `KORDRUN_REQUIRE_OVERRIDES`, `DAYFLOW_REQUIRE_OVERRIDES` | `1` |
| `KORDRUN_MACHINE_FILE` | unset |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `0` |
| every `OTEL_*` | removed |

### CLI flow
The runtime is `node <T>/candidate/<extracted plugin>/tools/workflow/plugin-runtime.mjs`.
1. **Proof baseline:** `git ls-remote origin refs/heads/<task-branch>` and `gh pr list --repo mmihaylov94/dayflow --head <task-branch> --state all --json number`. Both should be empty.
2. **Start:** `start live-check --prompt-file <T>/prompt.md --base P`. The prompt contains the line "Deliver as a local commit only; do not push or open a pull request." and a request for an `extra_verification` override.
3. **Overrides:** `override` for `/task/delivery_mode` = `local-commit`, and for `/task/extra_verification` = `["workflow-validate"]`, each quoting the prompt.
4. **Resume** in a new process. Check that overrides are applied (Minor 7).
5. **Profile check:** `dispatch-profile --role planner --worker W-live` reflects the effective profile.
6. **Verification:**
   - `verify context`;
   - `verify select` for rule `shared-kotlin` with `--shell powershell`, then run the lines in PowerShell;
   - `verify select --shell posix`, then run the lines in Git Bash. Gradle runs sequentially, one runner;
   - `verify check`.
7. **Commit locally** in the clone.
8. **Delivery:** `delivery-context` should show `local-commit` with `argv:{}`. `ci-readiness` should be `blocked`/`local-commit`. A `record` of a `published` delivery must be refused, and `local-complete` accepted.
9. **Report:** `report <task>`, inside the clone only.
10. **Proof after:** repeat step 1; both still empty.

### Claude session (C4)
1. Use a fresh clone.
2. Session settings file `<T>/session-settings.json`, passed with `claude --settings`. Its `env` holds the same values as the table above, with `OTEL_*` keys set to `""` (names taken from the user settings, which were read for names only). It also has `enabledPlugins` with the installed Kordrun plugin set to `false`.
3. Launch with `--plugin-dir <T>/candidate/<plugin>`.
4. **Plugin-load check:**
   - `/plugin`, or the plugin list, shows exactly one `kordrun` (mechanism unverified);
   - the temporary store shows exactly one `SessionStart` event per session.
   - If either check fails, stop and report the session as a remaining gate.
5. **Session 1:** `/kordrun:task` with a probe request: start, record the local-commit override, run `dispatch-profile` for planner, stop.
6. **Session 2:** resume that task path through the plugin's resume entry (exact invocation per USER_WORKFLOWS, unverified).
7. Repeat the `ls-remote` and `gh pr list` proof after the sessions.

**Isolation check after the runs** (read-only; values never printed):
- this run's session IDs and task ID do not appear in the real user store or the collector data directory;
- the hashes of real Dayflow refs and worktrees are unchanged.

**Cleanup:**
- Delete `<T>` only after checking that the path is under the run's temporary root and is not a link.
- Then confirm the real Dayflow `worktree list` is unchanged.

**Evidence** goes to Kordrun `docs/tasks/<task>/evidence/NNN-dayflow-live-*.{json,md}`:
- what is kept: commands as argv, exit codes, JSON outputs, the archive hash and manifest, `P`, the session IDs, and a scrubbed Gradle summary tail;
- `<T>` becomes `<temp>`, the user home becomes `<home>`, and no environment values are included;
- a scan for drive and POSIX absolute paths and for credential shapes runs before committing.

### Candidate drift (M5)
- `plugin/**`, the packaged tools and the schema are frozen after J1 passes.
- At the final head: `pack:local`, extract, and compare per-file hashes with the J2 manifest.
- If any packaged file differs, re-run the CLI flow.

### Historical reports (M8)
- In a temporary clone of Kordrun at the snapshot, run `report` on each historical `docs/tasks/*` task twice: once with the runtime from `1a044c8` and once with the candidate.
- Compare the `report_id` values.
- Never run this in the real checkout.

## 5. Sequencing and changed verification rows

**Sequence:**
1. **P0:** the coordinator pastes the pinned interfaces into the briefs.
2. **P1:** A, B and T work in parallel. T's tests are expected to fail until J1.
3. **P1b:** when B finishes, D starts. Dayflow tooling checks run on Windows and WSL.
4. **J1:** A owns all Kordrun files: wiring, shared-test updates, all suites passing. Then freeze `plugin/**` and the packaged files.
5. **J2:** one check runner; manifest recorded.
6. **P3:** Dayflow CLI flow, then the C4 session (coordinator or D).
7. **Review:** at most 2 repair rounds. A repair to a packaged file means re-running J2 and the CLI flow.
8. **Docs:** unpackaged files only.
9. **Final head:** `npm run check` and the manifest comparison.
10. **Delivery:** draft PRs. The Dayflow PR body links the Kordrun PR and states:
    - the merge order: Kordrun first, then update the user-level plugin, then Dayflow;
    - that the audit for this change lives in the Kordrun task (D-01, the AGENTS.md:33 deviation);
    - that the Dayflow `docs/tasks` diff is empty.

| Row | Check | Label |
|---|---|---|
| J2 Linux | `wsl -d Ubuntu -- bash -lc 'mise exec node@22.23.5 -- npm run check'` on a WSL-side clone of the snapshot | F (local Linux) |
| J2 manifest | `pack:local`, extract, per-file SHA-256 manifest; compared again at the final head | F |
| Upgrade history | Temporary-clone `report_id` comparison, old runtime against candidate; plus the user-store fixture | F + L (read-only, in a clone) |
| Local-only delivery | Fixtures, plus the live CLI proof (`ls-remote`, `gh pr list` before and after, the pre-push guard), plus skill text asserting the stop line | F + L (live CLI) |
| Legacy capture parity | `legacy-capture.test.mjs`: the same payloads through Dayflow's legacy hook (a copy loaded from the Dayflow worktree, opt-in through `KORDRUN_DAYFLOW_CHECKOUT`) and through the plugin hook give equal events, ignoring IDs and timestamps, and equal Dayflow `audit-report` output | F (opt-in) |
| Isolation | Session and task IDs absent from the real store; real Dayflow refs and worktrees unchanged | L |
| C4 | One `kordrun` plugin loaded; one `SessionStart` per session; startup, resume and the planner profile check | L (live Claude) or a remaining gate |
| Dayflow profile duplication | Dayflow `workflow.test.mjs`: `PROFILES` equal the active config's effective profiles | F |

## 6. Implementer brief outlines

**A (config consumers, `plugin/**`; J1 integrator)**
- **Goal:**
  - legacy CLI hand-off;
  - validator profiles;
  - `runtime override` with the `task-override` record and `override` phase;
  - `taskOverrides()` used at `plugin-runtime.mjs:249` and `:415`, with `changedSources` extended;
  - recorder concurrency and local-commit rules;
  - local-commit output in `delivery-context` and `ci-readiness`;
  - `ci-inventory.mjs` and its `ci-readiness` integration;
  - `captureHook`: legacy bindings, conflict propagation, store directory from `projectStoreDir`;
  - `prepare` excludes both stores;
  - every skill gets the override step and the local-commit stop line;
  - `UNMIGRATED` list updated.
- **Pinned:** section 2. B's interfaces from section 1 are stubbed until J1.
- **Do not:** edit B's or T's files in P1, run real services, or touch `plugin/**` after the freeze.
- **Scoped checks:** your existing tests.
- **Return:** changed files, test results, deviations.

**B (machine-local and rename; packaging)**
- **Goal:**
  - `machine-local.mjs` per section 1;
  - store-directory parameters and `projectStoreDir`/`userStoreDir` in `agent-audit`;
  - `audit-report` paths and user store;
  - `collector` `hookDataDir`, mismatch, install refusal (injected scheduler) and both identities;
  - guard OR everywhere;
  - loader `ENVS`, conflict rule and labels, with updated M-01..M-04 golden tests;
  - add `machine-local.mjs` and `ci-inventory.mjs` to the pack inclusion list and package test.
- **Do not:** start, stop or install any service, use real ports, or touch the real store. The collector tests run under the guard.
- **Return:** changed files, the exported signatures as built, test results.

**T (new tests only)**
- **Files:** the 9 new test files listed in section 2, coded against the pinned interfaces and codes.
- **Coverage:**
  - checklist rows 1–3, 5, 8, 9, 11, 12, 13, 19b;
  - Minor 7 (override after start, then dispatch-profile, then resume in a new process);
  - C3 blocking;
  - credential and machine-value canaries built from parts at run time.
- **Isolation:** temporary git repositories, isolated stores; no network, Claude or services.
- **Opt-in tests** (`dayflow-equality` live part, `dayflow-live`, legacy parity) skip unless `KORDRUN_DAYFLOW_CHECKOUT` is set.
- **Return:** the test list mapped to case IDs, and the expected-failure list until J1.

**D (Dayflow worktree only)**
- **Goal:**
  - `kordrun.config.json`: the example plus the required survey deltas, plus DATA_MODEL and ARCHITECTURE docs (D-02);
  - `.claude/settings.json` becomes `{"autoMemoryEnabled": false}`;
  - `validate.mjs` rejects any `hooks` or `agent-audit.mjs` reference and exports `PROFILES`;
  - `workflow.test.mjs` gets the legacy-hook rejection test and the profile-equality test;
  - guidance docs name `/kordrun:task|bug` as the entry point, keep `/dayflow-*` and `start-task.mjs` only for in-flight historical tasks (captured through the plugin hook after `bind`; losing events before `bind` is a documented gap), and correct the statements that become false.
- **Do not:** change anything under `docs/tasks`, any app code, or the main Dayflow checkout.
- **Checks:** Dayflow `node --test` (three files) and `validate.mjs` on Windows and WSL.
- **Return:** the diff summary, check results, and commit `P`.

## Remaining risks and contract amendments (additions to the final plan)

**Contract amendments:**
- §5 and example (k): `KORDRUN_*` names, `KORDRUN_CLAUDE_EXECUTABLE`, and `DAYFLOW_CLAUDE_BIN` as the legacy name.
- §15:306: `claude_executable` now has an environment variable.
- §15:344: A-03 is delivered.
- §15:333: inventory is derived from the files.
- New §15 decisions: store discovery and split guard, legacy-binding capture, concurrency and local-commit rules, overrides with quotes.
- VALIDATION_CASES §7 (file-format cases) and §18.

**Known limits:**
- Minor 6, `hasLegacyHooks` scope: a session launched from a legacy-hook checkout that moves into a migrated one is not handled. This is documented.
- Capture before `bind` for legacy `/dayflow-*` sessions is lost. This is documented and reported in the outcome.

**Unverified mechanics:**
- The C4 plugin-load and settings-precedence behaviour. It is checked live, and the session becomes a remaining gate if the check fails.
- The `include` form of Dayflow's tooling matrix.
- The path of the pack/artifact build script.

Files referenced:
- `c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/{decisions.md, agents/006-critic-resume-result.md, agents/007-planner-revision-prompt.md}`
- `c:/Users/mmiha/Programming/kordrun/tools/workflow/{agent-audit.mjs (:13, :189-222, :331), plugin-runtime.mjs (:141, :426-485), collector.mjs (:574-584, :639-645)}`
- `c:/Users/mmiha/Programming/kordrun/plugin/hooks/hooks.json`
