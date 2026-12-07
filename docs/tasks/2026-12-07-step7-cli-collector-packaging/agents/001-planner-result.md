# D001 draft plan for roadmap step 7: packaged CLI, collector updates and rollback

This is a draft for critique and user clarification. Nothing has been implemented and no files were written. I read the request, `AGENTS.md`, `CLAUDE.md`, roadmap steps 6, 7 and F-05, `package.json`, `scripts/pack.mjs`, `tests/package.test.mjs`, `scripts/plugin-package.mjs`, the `USER_WORKFLOWS.md` install and upgrade sections, the collector lifecycle code in `collector.mjs` (plus `collector-windows.mjs`, `machine-local.mjs` and `audit-store.mjs`), parts of `collector.test.mjs`, the opt-in lifecycle test, the collector chapter of `AGENT_AUDIT.md`, the `report` entry points and the CI workflow.

## 1. Goal, exclusions, assumptions

**Goal.** Deliver step 7 in one PR:
- A private, versioned npm tarball with a `kordrun` executable that installs from a local file and needs no checkout.
- A way to pick and verify an exact release.
- Compatibility checks across the CLI, plugin, collector and audit store before anything changes.
- One explicit `init`, plus registration, diagnostics, reporting, service management, update, rollback and removal through the same CLI.
- A safe update of a running Windows collector, with automatic restore and an explicit rollback.
- F-05: collector versions that do not change with line endings.
- Acceptance of the real tarball from an unrelated repository, then docs, roadmap and the task audit.

**Exclusions:**
- Permission profiles and settings management (step 8).
- A Linux Mint or any non-Windows background service (step 9). On Linux the CLI reports the service as unsupported.
- Migrating projects or the live Dayflow install (step 10).
- PostgreSQL (steps 11–13).
- npm publication or any registry access.
- Moving or copying a legacy store.
- Replacing the live `DayflowTokenCollector`. `init` keeps refusing while that task exists.
- Self-updating the CLI binary. npm owns the CLI (see Q1).

**Assumptions to check during implementation (not confirmed from the code):**
- A1: `npm install -g --prefix <dir> <tgz> --offline` creates working bin shims on Windows (`kordrun.cmd` and `.ps1`) and Linux (`bin/kordrun`) with no lifecycle scripts, and does not rewrite the installed `package.json`. The release digest therefore uses a canonical projection of `package.json`, not its raw bytes.
- A2: `npm pack` of LF-normalized staged files gives byte-identical tarballs on Windows and WSL. If it does not, `release_hash` is the only cross-platform trust anchor and the tarball sha256 is recorded per build.
- A3: The installed plugin runtime's `start` and `bind` work in an unrelated temporary repository that has a local bare `origin`. If start preconditions block this, the test writer records the fallback (a legacy task directory plus `agent-audit.mjs bind`).
- A4: `validate.mjs` has no rule that breaks when `bin/` and `tools/cli/` are added. Not checked.
- A5: The request authorizes creating, starting and deleting isolated `DayflowTest-*` scheduled tasks for acceptance. AGENTS.md requires explicit authorization for machine services, and the request says "Run the lifecycle tests against an isolated Windows collector". It does not authorize any real-account install.

## 2. Architecture

### 2.1 Package and `bin`
- `package.json`:
  - version `0.3.0-dev.0`
  - `"bin": {"kordrun": "bin/kordrun.mjs"}`
  - add `bin/` and `tools/cli/*.mjs` to `files`
  - keep `private: true`, no lifecycle scripts, no dependencies
- `bin/kordrun.mjs` is a thin shebang file that imports `tools/cli/main.mjs`. The package root comes from `import.meta.url`.
- New script `npm run release:pack` (`scripts/release-pack.mjs`), run through npm like `pack.mjs`:
  1. Copy the `files` set into `dist/release-staging/<uuid>/`, normalizing text to LF with no BOM and refusing binary or oversized files.
  2. Compute `release_hash` with the step 6 `canonicalDigest`, over the normalized file map plus a canonical `package.json` (name, base version, private, type, bin, engines, files), with the base version.
  3. Set the staged version to `<base>.<release_hash[0..12]>`, the same technique as the plugin manifest.
  4. Write `kordrun-release.json` into the stage. It holds `{schema:1, version, base_version, release_hash, files:{name:sha256}, compat:{...}, plugin:{version, source_hash}, collector:{version, files}}` and is excluded from its own digest.
  5. Run `npm pack --ignore-scripts --offline` in the stage.
  6. Output `dist/kordrun-<version>.tgz` and a sidecar `.tgz.json` with `{version, release_hash, tarball_sha256, file_count}`, and print it as one JSON line.
- `npm run pack:local` and its test stay unchanged.

### 2.2 Trust anchor and choosing an exact release
- The tarball name carries the exact version and a hash prefix.
- `kordrun verify --tarball <file> --sha256 <hex>` checks the bytes before install.
- After install, `kordrun verify --release-hash <hex>` recomputes the digest from the installed package and compares it with `kordrun-release.json` and the value given.
- Trusted values come from a new hosted CI line, comparable to the step 6 `source_hash` line: `Kordrun release: version=<v> release_hash=<64hex> tarball_sha256=<64hex>`. Only `release_hash` must match across the two jobs (A2).
- `verify` proves the release is internally consistent, not where it came from. The docs say so, as step 6 does.

### 2.3 CLI vs managed release (recommended model A; see Q1)
- npm owns the CLI. The user runs `npm install -g <tgz>`.
- Kordrun owns the managed components through a release store in the Kordrun home: `--home`, then `KORDRUN_HOME`, then the default `%LOCALAPPDATA%\Kordrun` or `$XDG_DATA_HOME/kordrun`. This is not a new machine-local pointer, so the contract schema does not change.
- Store layout:
  - `<home>/releases/<version>/release.json`: a copy of `kordrun-release.json` plus `staged_at`.
  - `<home>/releases/<version>/collector/`: normalized app files with per-file sha256.
  - `<home>/releases/<version>/plugin/<source_hash>/`: the built plugin artifact.
  - `<home>/installation.json`, written by atomic replace. It holds `{schema:1, management_schema:1, current, previous:[...], config_home, config_home_source, collector:{enabled, install_dir, data_dir, port, task_name, task_candidates}|null, history:[{at, action, from, to, outcome}]}`.
  - `<home>/kordrun.lock`: an exclusive-create lock with no age takeover. A held lock gives `kordrun-locked`, with manual recovery text.
- `update` applies the running CLI's own release. `rollback` applies a retained release from the store. The CLI itself is rolled back only through npm, and the docs give that command.
- `status` warns when the CLI release differs from the active release (`cli-differs-from-active`).
- After a successful update the store keeps the current release plus the two previous ones. Only verified, Kordrun-written release folders are pruned.

### 2.4 Compatibility matrix and where versions are declared
`tools/cli/compat.mjs` exports `COMPAT`, which is copied into every `kordrun-release.json`:

| Component | Declared in | Value | Check |
| --- | --- | --- | --- |
| CLI and package | `package.json` version, `kordrun-release.json` | `management_schema: 1` | The state's and the target release's `management_schema` must be supported by the running CLI |
| Plugin artifact | `plugin-package.mjs` `SCHEMA_VERSION`, `kordrun-install.json` | `plugin_artifact_schema: 2` | An installed copy must be schema 2, verified, and have the source_hash recorded in the state |
| Collector | `install.json` `schema`, health `service`, control header | `collector_install_schema: 1`, `collector_protocol: 1`, identities from `SERVICE_IDENTITIES` | Existing `install.json` schema supported; the health identity is known; no legacy-named task |
| Audit store | `audit-store.mjs` `LAYOUT_VERSION` | `audit_layouts: [1]` | An existing `layout.json` version must be listed; store conflict or split errors refuse |
| Node | `engines` | `node_min: 22` | `process.version` |

`checkCompatibility(input) -> {ok, refusals:[{component, reason, message}]}` is a pure function. It runs, together with candidate verification, before every mutating command. Refusals change nothing.

### 2.5 F-05: collector version identity
- `collectorVersion(dir)` becomes `1.1.0+<hash12>`, hashed over `name\0 + LF-normalized text with BOM stripped + \0` for each `APP_FILES` entry.
- A missing file throws `collector-files-missing` and is never skipped. Invalid UTF-8 is hashed as raw bytes, so a corrupt file is never treated as identical.
- Release stores and installed `app/` files are written normalized, so their per-file sha256 values serve as the integrity check. `status` and `doctor` report edited installed files.
- The supervisor (`run --config`) computes `collectorVersion(APP_DIR)` at start. If it differs from `config.version`, it logs `version-mismatch` and exits 1. A healthy health response whose `collector_version` equals the expected value therefore also proves which code is running. No change to `agent-audit.mjs`.

### 2.6 Collector switch sequence
The existing `install()` deletes `app.old` before the health check and has no restore when startup fails. This changes in `collector.mjs` through a new exported `installCollector(opts, deps)`, which `install()` wraps:
1. **Preflight** (by the caller and inside the function):
   - The candidate folder's hashes and `collectorVersion` match `release.json`.
   - Node 22 or newer.
   - No legacy task name exists (not checked under the guard).
   - The store layout is compatible.
   - The managed task is absent or its action points at this install directory.
2. **Stage** `app.new` and re-verify its hashes.
3. **Stop** only the managed instance with `stopInstance({data_dir, port, installDir})` (control token, then a verified supervisor kill). If the stop fails, delete `app.new`; nothing changed (exit 1).
4. **Switch**:
   - Write `install.previous.json`, the crash-recovery marker holding the previous config.
   - Rename `app` to `app.old`, then `app.new` to `app`.
   - Replace `install.json`.
   - Recreate the managed task XML. The action path is unchanged; only StartBoundary and task fields change.
5. **Start** with `enable` and `run`, then `waitHealthy(expected version, data_dir_id)` within `--wait-seconds`, default 30.
6. **Healthy:** remove `app.old` and the marker. Outcome `upgraded`.
7. **Failure in steps 4–5:**
   - Stop the new instance with a verified stop.
   - Move the failed copy to `app.failed`, then delete it after the restore.
   - Rename `app.old` back to `app`, restore `install.json`, recreate the previous task, run it, then `waitHealthy(previous.version)`.
   - Outcome `restored` (exit 5) or `restore-failed` (exit 6, the marker kept, recovery text printed).
8. **Interrupted switch:** a later `update`, `rollback`, `init` or `remove` that finds `install.previous.json` runs the restore in step 7 first and reports it. `doctor` reports `interrupted-switch`.

`update` order:
1. Lock.
2. Compatibility and candidate verification.
3. Stage the release.
4. Replace the plugin (2.8).
5. Switch the collector.
6. If the collector ends `restored`, put the previous plugin back as well.
7. `installation.json` changes only after both components succeed.

Open Claude sessions keep the plugin copy they loaded; the docs say so.

### 2.7 Explicit rollback
- `rollback [--to <version>]` defaults to `previous[0]`.
- It re-verifies the retained release (`release.json`, collector hashes, `verifyPlugin` on the stored artifact), checks compatibility, and runs the same plugin replace and collector switch with automatic restore.
- On success, `current` becomes the target and the old current moves to the front of `previous`.
- Refused with nothing changed: no previous release (`no-previous-release`), an unknown `--to` (`release-not-retained`), or an unsupported `management_schema`.

### 2.8 Plugin: managed upgrade without weakening step 6
- `installPlugin` and its `different-version` refusal stay unchanged.
- New export `replacePlugin(artifact, configHome, {expectedSourceHash}) -> {target, version, source_hash, previous_source_hash, unchanged, leftover_staging, leftover_retired}`:
  1. The installed `skills/kordrun` must pass `verifyPlugin(target, targetContext)` and its `source_hash` must equal `expectedSourceHash` (the state's current plugin). Otherwise it refuses with the existing reasons: `content-changed`, `unowned-files`, `missing-files`, `metadata-invalid`, `not-managed`, `link-target`, `different-version` (legacy schema 1), plus a new `plugin-unmanaged-version` for a valid copy whose hash is not in the state.
  2. Rename the target to `<config-home>/.kordrun-retired-<uuid>`. This is the same device, as the existing check ensures.
  3. Publish the new copy through the existing staging and `publish` path.
  4. On failure, rename the retired copy back.
  5. On success, delete the retired copy only after re-verifying that it equals the expected hash. Otherwise keep it and report it.
- New export `removePlugin(configHome, {expectedSourceHash})`, with the same verification, then retire and delete.

### 2.9 Idempotent `init` and safe `remove`
**`init`:**
1. Lock and preflight everything. A failed preflight leaves no files.
2. Stage the release.
3. Install the plugin with `installPlugin`. An identical copy is a no-op.
4. Install the collector with `installCollector` (Windows, unless `--no-collector`).
5. Write the state.

Re-running `init` with the same release gives `unchanged: true`. It ensures the task is enabled and healthy and changes no files. A partial earlier state is completed. A state with a different current release is refused as `use-update`.

**`remove`:**
1. Preflight. An edited or foreign plugin, or a collector task that is not ours, refuses the whole command with nothing changed.
2. Uninstall the collector through the existing logic: disable, stop and remove only tasks whose action points at our install directory, revert only the telemetry keys Kordrun wrote, and remove the install directory.
3. `removePlugin`.
4. Delete the release store and `installation.json`.

`remove` never deletes the audit data directory, its `layout.json`, events or project registrations; it has no `--delete-data`. It never touches legacy Dayflow tasks or directories, other `skills/*` plugins or unrelated settings. The npm CLI is uninstalled by the user (`npm uninstall -g kordrun`).

### 2.10 Reuse
- `project register|unregister|list` use the existing collector `register`, `unregister` and `projects`. The register warning changes: when a managed plugin install exists, it says sessions are attributed once a Kordrun task binds them, instead of the misleading Dayflow-hook warning.
- `service start|stop|status` use the collector's `start`, `stop` and `status`.
- `telemetry setup|revert|status` use the collector's `telemetry` command (subject to Q2).
- `report <task-dir>` uses `plugin-runtime.mjs main(['report', dir], cwd)`.
- Location resolution keeps `machine-local.mjs` precedence for the install and data directories. The Kordrun home uses flag, then `KORDRUN_HOME`, then the default.

## 3. Command surface

All commands take `--json`. JSON output is one object: `{kind:'kordrun-result', command, ok, exit, outcome, cli:{version, release_hash}, active:{version}|null, components:{plugin, collector}, changed:[...], refusals:[{component, reason, message}], warnings:[], next:[]}`. As today, messages never echo paths taken from the environment or the machine file.

| Command | Flags | Effect |
| --- | --- | --- |
| `kordrun version` | | CLI release, compatibility, active release, component versions |
| `kordrun verify` | `[--release-hash H]` or `--tarball F --sha256 H` | Self-verification or tarball check |
| `kordrun doctor` | | Read-only: compatibility, integrity of the store, plugin and app, interrupted switch, lock |
| `kordrun status` | | Installation, collector status (counters, task, health), plugin, retained releases |
| `kordrun init` | `--home --config-home --install-dir --data-dir --port --task-name [--no-collector] [--telemetry --settings F] [--wait-seconds N]` | First setup, idempotent |
| `kordrun update` | `[--wait-seconds N]` (locations come from the state) | Apply this CLI's release |
| `kordrun rollback` | `[--to V] [--wait-seconds N]` | Switch to a retained release |
| `kordrun remove` | | Remove managed components, keep data |
| `kordrun service start\|stop\|status` | | Managed task only; Linux returns exit 7 |
| `kordrun project register [path]\|unregister [path]\|list` | `--data-dir` | Store registrations |
| `kordrun report <task-dir>` | | Audit report in the current repository |
| `kordrun telemetry setup\|revert\|status` | `--settings` | Existing behavior (Q2) |

**Exit codes:**
- 0: ok or no-op.
- 1: refused or failed, nothing changed. This includes compatibility, verification, foreign, locked and guard refusals.
- 2: usage.
- 3: not installed (no state).
- 4: installed but the collector is unhealthy.
- 5: update or rollback failed, previous release restored and healthy.
- 6: failed and the restore failed or could not be verified (manual recovery printed).
- 7: unsupported on this platform (the service on Linux).

**Test guard** (`KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1`):
- `init`, `update`, `rollback`, `remove`, `service`, `telemetry`: refuse the default home, Claude directory, install directory, data directory and settings path (including the real account's defaults through `realDefaultKeys`), task names without the `DayflowTest-` prefix, and ports 4319 and 4320. They never query the real legacy task names, and the scheduler is created with `requirePrefix`.
- `project`, `report`, `status`, `doctor`: refuse the default data directory and home.
- `version` and `verify`: no locations, so no guard effect.

## 4. Acceptance criteria

Check types:
- **F**: fixture test in `npm test`, which runs in both hosted OSes. Collector switch fixtures use real supervisor processes with the existing fake scheduler (the `fakeWorld` pattern).
- **W**: real isolated Windows service with a `DayflowTest-*` task (opt-in).
- **T**: actual tarball from an unrelated repository after the checkout is unavailable.
- **L**: Linux (WSL2 and hosted ubuntu).
- **D**: docs review.
- **H**: hosted CI.

| # | Criterion | Check |
| --- | --- | --- |
| AC-01 | `release:pack` produces the tarball and sidecar. The package is private, has no lifecycle scripts or dependencies, has the `kordrun` bin and an explicit file list, and contains no task audits, `.kordrun`/`.dayflow`, secrets or `dist`. | F, H |
| AC-02 | `release_hash` is identical for builds from a default Windows clone, a CRLF-forced Windows clone and a WSL clone. Tarball sha256 equality is recorded, not required (A2). | T, L |
| AC-03 | Offline install into an isolated npm prefix. `kordrun version` and `verify --release-hash` pass. An edited installed file gives `content-changed`. A wrong hash gives `release-mismatch`. A wrong tarball sha256 is refused. | F, T, L |
| AC-04 | No checkout needed. Built from a fresh clone of the freeze commit, which is deleted before the run. Run from an unrelated git repository. No installed file, `installation.json`, `install.json`, task action or environment variable used references the clone or the working checkout. | T |
| AC-05 | Incompatible versions are refused with exit 1 and identical before/after tree hashes (home, Claude directory, install directory, data directory) and an unchanged task list. Cases: audit layout 2, unsupported `management_schema` in the state, a legacy schema 1 plugin, a legacy collector task (fixture), Node below 22, a corrupted candidate, and a release tarball whose compatibility excludes the current layout. | F (all), T (layout, legacy plugin, corrupt candidate, incompatible tarball) |
| AC-06 | First setup: the release is staged and verified, the plugin is installed and verified with the release's source_hash, and the `DayflowTest-` task runs one supervisor and one worker, healthy at the expected version. The state is written. | W+T |
| AC-07 | Repeated setup: `unchanged: true`, exit 0, identical hashes of the store, plugin and app, still one task and one supervisor/worker pair. `init` after a partial setup completes the missing part. `init` with a different active release gives `use-update`. | F, W+T |
| AC-08 | Foreign and unrelated state is preserved through init, update, rollback and remove. Covered: unrelated keys in an isolated `settings.json`, `skills/other-plugin/`, and a non-Kordrun `skills/kordrun` (refused `not-managed`, unchanged). Read-only before/after checks: the real `DayflowTokenCollector` state, the `%LOCALAPPDATA%\Dayflow` tree hash, and the hash of the real `~/.claude/skills/kordrun`. | F, W+T |
| AC-09 | Registration, diagnostics and service: `project register/list/unregister`, `status`, `doctor`, `service stop/start/status` with documented JSON and exit codes. | F, W+T, L |
| AC-10 | Successful upgrade: install the T2 CLI into the same prefix, then `kordrun update`. Compatibility runs first, the plugin is replaced and verified, only the managed task is stopped and restarted (a second unrelated `DayflowTest-` task is untouched), the collector is healthy at T2's version with matching code, the previous release is retained and the state is updated. | W+T |
| AC-11 | After the upgrade, a registered project records and reports an event. In the unrelated repository: the installed plugin runtime `start` and `bind` (A3), an OTLP log POST to the isolated port, then `kordrun report` shows `api_request_count` of at least 1. Events from before the upgrade are still counted. | W+T |
| AC-12 | Failed upgrade with automatic recovery: a T3 candidate whose collector exits at startup gives `update` exit 5. The previous version is healthy, the previous plugin is back, the state is unchanged, the switch leftovers are cleaned up, registrations and events are unchanged, and a new event is still recorded and reported. | W+T |
| AC-13 | Injected failures: stop fails (exit 1), rename fails, task create fails, health timeout (exit 5), restore fails (exit 6), and an interrupted-switch marker is restored by the next command. | F |
| AC-14 | Explicit rollback from T2 to T1: verified, healthy at T1's version, plugin T1, state updated. `--to` unknown and "no previous" are refused with nothing changed. | W+T, F |
| AC-15 | Removal: only the managed task is removed, along with the install directory, managed plugin, store and state, and only Kordrun-written telemetry keys are reverted. The data directory, events and registrations remain, and a later `init` sees the registrations. An edited plugin refuses the whole removal. No task from the run remains. | W+T, F |
| AC-16 | F-05: CRLF/BOM and LF copies get the same id; a one-byte code change gets a different one; a missing file raises an error; invalid UTF-8 gets a different id; an edited installed app is reported; the supervisor refuses `version-mismatch`. | F, L |
| AC-17 | Step 6 refusals are kept. `plugin:install` still refuses `different-version`. `replacePlugin` and `removePlugin` refuse edited, foreign, legacy and link targets with nothing changed. The existing `plugin-install.test.mjs` passes unmodified. | F |
| AC-18 | The guard table in section 3 holds for every command. | F |
| AC-19 | Linux portable path: pack, prefix install, `version`, `verify`, `init --no-collector`, `project`, `report`, plugin-only update and rollback, `remove`. `service` returns exit 7. | L (WSL via the tarball script; hosted via the package test) |
| AC-20 | The CI release line appears on both jobs with equal `release_hash`, and the required Linux and Windows checks pass on the final head. | H |
| AC-21 | `USER_WORKFLOWS.md` has copyable setup, status, upgrade, rollback and removal commands for both a real install and an isolated trial, plus the trust anchor and limits. `AGENT_AUDIT.md` collector section, roadmap step 7 checklist, F-05 row, and `AGENTS.md`, `CLAUDE.md` and README are consistent. | D |
| AC-22 | The evidence records name, for each AC, whether it used a real service or fixtures. One step 7 task audit. | D |
| AC-23 | Two concurrent lifecycle commands: the second gets `kordrun-locked` with nothing changed. | F |

## 5. Code map and ownership

**I1: release, compatibility, plugin, package, CI, docs**
- `package.json`: version, `bin`, `files`, the `release:pack` script, and new test names added to `test`.
- `scripts/release-pack.mjs` (new).
- `tools/cli/release.mjs` (new):
  - `computeRelease(pkgRoot)` returns `{version, base_version, release_hash, files}`.
  - `verifyPackage(pkgRoot, {expectHash})` returns the manifest or throws `ReleaseError(reason)`.
  - `stageRelease(pkgRoot, home)` returns `{version, dir, manifest}`. It is idempotent and verifies an existing copy.
  - `readRelease(home, version)` verifies.
  - `listReleases(home)`.
  - `pruneReleases(home, keep)`.
  - `sha256File(path)`.
- `tools/cli/compat.mjs` (new): `COMPAT` and `checkCompatibility(input)`.
- `scripts/plugin-package.mjs`: `replacePlugin` and `removePlugin` exports only. Existing functions unchanged.
- `.github/workflows/workflow-tools.yml`: the release step and its line.
- Docs: `USER_WORKFLOWS.md`, `AGENT_AUDIT.md`, roadmap, README, `AGENTS.md`, `CLAUDE.md`. Evidence rows are filled by the coordinator after acceptance.

**I2: collector and CLI orchestration**
- `tools/workflow/collector.mjs`:
  - F-05 `collectorVersion`.
  - The supervisor `version-mismatch` refusal.
  - `installCollector(opts, deps)` returns `{code, outcome:'installed'|'unchanged'|'upgraded'|'restored'|'restore-failed'|'refused', version, previous_version, healthy, restored_healthy}`, with `install()` as a wrapper.
  - An exported `uninstallCollector(opts, deps)` taken from `uninstallCommand`.
  - The register warning wording.
- `tools/workflow/collector.test.mjs`: only the updates forced by changed behavior (for example `[A4]` keeps its assertions, and health-failure cases now expect a restore).
- `bin/kordrun.mjs`, `tools/cli/main.mjs` (`main(argv, deps)` with deps `{env, platform, scheduler, probe, exec, now, out, err, waitMs}`), `tools/cli/lifecycle.mjs` (init, update, rollback, remove and the interrupted-switch restore) and `tools/cli/state.mjs` (state read/write and the lock).

**T: test writer** (new files only, plus package-test extensions)
- `tests/release.test.mjs`: AC-01, AC-03 and AC-16 identity parts.
- `tests/compat.test.mjs`: AC-05.
- `tests/plugin-replace.test.mjs`: AC-17.
- `tests/collector-upgrade.test.mjs`: AC-12 and AC-13 fixture parts, AC-16.
- `tests/kordrun-cli.test.mjs`: AC-07, AC-09, AC-14, AC-15, AC-18 and AC-23 fixtures.
- `tests/package.test.mjs`, extended: prefix install of the release tarball, `kordrun version`, `verify`, `init --no-collector` in isolated homes, `register`, `report`, `remove`. Runs on both hosted OSes and covers AC-19 hosted.
- Opt-in, not in `npm test`: `scripts/acceptance/step7-tarball.mjs`. It sits outside the packaged `scripts/*.mjs` glob. It has a build phase (fresh clone, then T1, T2 = version bump, T3 = broken collector, T4 = incompatible compatibility; then the clone is deleted) and a run phase (`--mode windows-service` or `--mode portable`). It writes JSON and Markdown evidence.

**Settled interfaces between owners:** the signatures above, the `COMPAT` fields in 2.4, the `installation.json` and `release.json` schemas in 2.1 and 2.3, the exit codes and JSON shape in section 3, and the test file names (fixed now, so I1 can add them to `package.json`).

**Must keep passing:** everything currently in `npm test`, notably `plugin-install.test.mjs` unchanged, `package.test.mjs`, `collector.test.mjs`, `machine-local.test.mjs` and `rename-compat.test.mjs`. **Opt-in real tests, not in CI:** `collector-lifecycle.test.mjs` (existing, rerun as a regression) and the step 7 acceptance script.

## 6. Verification plan

1. `npm run check` on Windows (Node 26) and WSL2 Ubuntu (Node 22) on the final content, with counts recorded.
2. The opt-in existing `DAYFLOW_REAL_LIFECYCLE=1 node --test tools/workflow/collector-lifecycle.test.mjs` on Windows.
3. The tarball acceptance, Windows service mode, with `KORDRUN_REQUIRE_OVERRIDES=1`, `DayflowTest-<id>` tasks, a free non-default port, temporary home, Claude directory, npm prefix, npm cache, data directory and repository, and before/after snapshots of the real Dayflow task, `%LOCALAPPDATA%\Dayflow` and `~/.claude/skills/kordrun`.
4. Portable mode in WSL using the same tarballs.
5. Evidence files under the task's `evidence/`: release identity, Windows acceptance, Linux acceptance, isolation snapshot, and the real-versus-fixture matrix.
6. Hosted CI on the final head: both required checks, with the release line compared across jobs.

## 7. Questions for the user

1. **CLI and release model.**
   - (A) npm owns the CLI. `update` and `rollback` switch the plugin and collector through a Kordrun release store, and the CLI is rolled back with `npm install -g <old tgz>`.
   - (B) A self-managed launcher where `kordrun update --package <tgz>` and `rollback` also switch the CLI. This needs tar extraction and a shim, and is noticeably larger.
   - **Recommendation: A.**
2. **Claude telemetry settings in `init`.** Without telemetry the collector receives nothing; step 8 owns settings management.
   - (a) `init` never edits settings; a separate `kordrun telemetry setup`.
   - (b) `init` runs telemetry setup by default.
   - (c) Opt-in `init --telemetry`, plus the separate commands.
   - **Recommendation: c.** `remove` always reverts only the keys Kordrun wrote.
3. **A real Claude session in acceptance.**
   - (a) None: the event after the upgrade is a real collector receiving a synthetic OTLP request, with bind and report through the installed tarball.
   - (b) Also one short `claude -p` against the isolated upgraded collector. This costs tokens and writes transcript folders under `~/.claude/projects`, as in step 6.
   - **Recommendation: a.**
4. **The owner's real account.** A real `kordrun init` here will refuse, because of the live `DayflowTokenCollector` and the existing step 6 personal `skills/kordrun` (`plugin-unmanaged-version`).
   - (a) Ship the refusals and give isolated trial commands only; real-account adoption waits for steps 9 and 10.
   - (b) Add `init --adopt-plugin` to take over an unedited step 6 personal install by copying it into the store.
   - **Recommendation: a.**

The draft brief is `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step7-cli-collector-packaging\agents\001-planner-prompt.md` and the request is `prompts\001.md` in the same task folder.
