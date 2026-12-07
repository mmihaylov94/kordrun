# D004 planner result: plan revision 2

Saved by the coordinator from the completion notification text (the harness neutralized `<` as `&lt;`; angle
brackets restored).

# Plan revision 2 (D004): step 7 CLI and collector packaging

This revision is a delta against `agents/001-planner-result.md`, written R1 below. Sections not mentioned here stay as in R1. It covers the user's answers (Q1 A, Q2 c, Q3 a, Q4 a), every critique finding as dispositioned in `decisions/002-critique-dispositions.md`, and evidence 001, which confirms A1 on Windows. Nothing was implemented.

**Lock helpers.** From `tools/workflow/task-record.mjs` only `lockProcessSpace()` and `sameProcessSpace(a, b)` are exported and fit as they are. `withTaskLock` and its helpers (`acquireLock`, `takeOverLock`, `judgeLock`) are private, tied to `git rev-parse` and the task path, and synchronous; the home lock has to stay held across async health waits. So the home lock reuses the two exported functions and copies the same algorithm into a new module. `task-record.mjs` is not changed.

## 1. Architecture deltas

**D1. `check` command and tar reader (B1)**
- New read-only command `kordrun check <tgz> [--sha256 H]`. It takes no lock and never creates the home.
- Reading the tarball (`tools/cli/tar.mjs`):
  - Refuse a file over 64 MiB, then compute its sha256 and compare it with `H` if given.
  - `gunzipSync` with `maxOutputLength` set to 256 MiB.
  - Parse ustar: name plus prefix fields, octal size, typeflag. Accept regular files (`0`, NUL) and directories (`5`). Read the path from pax `x` headers and from GNU `L`. Skip pax `g`. Anything else, an entry outside `package/`, an absolute path or `..`, or a duplicate name is `tarball-invalid`.
- Checks on the contents:
  - `package/kordrun-release.json` exists and is valid. Every listed file is present with the listed sha256, and no regular file is unlisted.
  - `release_hash` is recomputed from the source map (D5).
  - `checkCompatibility` runs against the current state, store, plugin and collector.
- Documented upgrade order: `kordrun check`, then `npm install -g`, then `kordrun update`. `update` re-runs the compatibility checks anyway.
- First install: compare `Get-FileHash` / `sha256sum` with the sidecar or the CI line, then run `kordrun verify --release-hash H`.

**D2. Switch and restore order (B3, M4, health identity, Windows renames)**
- `installCollector`, an upgrade or rollback switch:
  1. Write the pending record (D3).
  2. Stage `app.new` and verify it.
  3. Disable the managed task.
  4. Verified stop of the managed instance.
  5. Write `install.previous.json`.
  6. Rename `app` to `app.old`, then `app.new` to `app`.
  7. Replace `install.json`.
  8. Recreate the task.
  9. Enable it.
  10. Run it.
  11. `waitHealthy`.
  12. Clean up `app.old` and the marker.
- Restore:
  1. Disable.
  2. Verified stop.
  3. Rename `app` to `app.failed`, then `app.old` back to `app`.
  4. Restore `install.json`.
  5. Recreate the previous task.
  6. Enable.
  7. Run.
  8. `waitHealthy(previous)`.
  9. Delete `app.failed` and the marker.
- All renames use the same retry on EPERM/EACCES/EBUSY as `plugin-package.mjs`.
- For managed installs, `waitHealthy` requires all of: `service === 'kordrun-agent-audit'`, `data_dir_id` matches, `collector_version === expected`.
- The supervisor (`run --config`) refuses `version-mismatch` (exit 1) when `collectorVersion(APP_DIR) !== config.version`.
- After a switch, the result carries the new `instance_id` and `started_at`, and tests assert they differ from the previous ones.
- An unchanged install (same version) keeps today's short path.

**D3. Pending record and two-component recovery (B4)**
- Before the first change, `installation.json.pending` is written by atomic replace. It is updated after each step. Clearing it together with the new `current` is the commit.
- New command `kordrun recover`. `init`, `update`, `rollback` and `remove` run the same recovery first under the lock, then stop with `recovered` and do not continue. `service`, `project` and `telemetry` refuse `pending-recovery`. `status` and `doctor` report the pending record.
- Recovery by action:
  - `update` / `rollback`:
    - **Finish** when the plugin verifies at `to.plugin_source_hash` and the collector, given one enable, run and wait if it is not running, is healthy at `to.collector_version`. The retired plugin copy is deleted only if it verifies at the `from` hash.
    - **Otherwise restore both**: the collector restore from D2 when `install.previous.json` or `app.old` exists; the plugin through `restorePlugin` (D9).
  - `init` / `remove`: resume forward. Every step is idempotent.
- Crash fixtures run in a child Node process, which calls `lifecycle` with a `checkpoint(step)` dependency that calls `process.exit(99)`. There is no environment fault switch in product code. Steps: `plugin-retired`, `plugin-published`, `collector-stopped`, `app-renamed`, `install-json-replaced`, `collector-started`.

**D4. `--tarball` retention and CLI rollback (M1)**
- `init --tarball F` and `update --tarball F` run D1 on `F`. Its `release_hash` must equal the running CLI's, otherwise `tarball-release-differs`. The file is copied to `<home>/releases/<v>/kordrun-<v>.tgz` and its sha256 is recorded.
- `rollback` and exit 5 put the exact command in `next`: `npm install -g --offline [--prefix <cli prefix>] "<retained tgz>"`. If no tarball was retained, they say so (`no-retained-tarball` warning).
- The CLI prefix comes from the package root (`<prefix>/node_modules/kordrun` on Windows, `<prefix>/lib/node_modules/kordrun` on POSIX). `--prefix` is printed only when the CLI does not sit under `npm prefix -g`, which is read from npm's environment if available, otherwise always printed.
- `update` by a CLI whose release is in `previous`, or whose base version is lower than the active one by semver precedence, refuses `use-rollback`. An equal base version with a different hash is allowed.

**D5. Release stage, version string, prebuilt plugin (M2, file map, version string)**
`scripts/release-pack.mjs`:
1. Stage the `files` set normalized to LF (as in R1).
2. Read the file list with `npm pack --dry-run --json` in the stage. npm adds `package.json`, README and LICENSE.
3. Compute the **source map**: every packed file except `claude-plugin/**` and `kordrun-release.json`, with `package.json` replaced by its canonical projection at the base version.
4. `release_hash = canonicalDigest(source map)`.
5. Set `version = <base>.r<release_hash[0..12]>` in the staged `package.json`.
6. `buildPlugin({root: stage, output: tmp})` and move the artifact to `stage/claude-plugin/`. Its embedded version is the release version.
7. Write `kordrun-release.json`.
8. Run dry-run again; the file map must equal the manifest's `files`.
9. `npm pack`.

The plugin is bound to the release by `plugin.source_hash`, the version inside it, and the per-file hashes. The CI step 6 plugin line (checkout version) is expected to differ from `plugin_source_hash`; the docs say so.

**D6. No manifest (M6)**
- With no `kordrun-release.json`, which covers a checkout run or a `pack:local` tarball:
  - `version` reports `released: false`.
  - `verify`, `init`, `update`, `rollback`, `remove` and `recover` refuse `release-manifest-missing`.
  - `check`, `status`, `doctor`, `project`, `report` and `service status` still work.
- `main(argv, deps)` takes `deps.pkgRoot`, so fixtures run from a staged release.

**D7. Lock and home (M7)**
Order of a mutating command:
1. Read-only preflight. Nothing is created.
2. `mkdir` the home, remembering whether it was created.
3. Take the lock.
4. Recover if a pending record exists.
5. Preflight again.
6. If refused here, release the lock and remove the home only if this command created it and it is now empty.

Lock details:
- Path `<home>/kordrun.lock`, exclusive create.
- Takeover only when the record is schema 1, `sameProcessSpace(own, record.process_space)` holds and `process.kill(pid, 0)` gives ESRCH. It goes through an exclusive claim file `<home>/kordrun.lock.takeover`, with the same byte comparison as task-record.
- Otherwise `kordrun-locked` (exit 1), naming the PID and `created_at` and giving manual recovery. Messages call the lock `<kordrun-home>/kordrun.lock` and never print a path.
- `init`, `update`, `rollback`, `remove`, `recover`, `service start|stop`, `project register|unregister` and `telemetry setup|revert` take the lock.

`remove` deletes only entries Kordrun wrote: `installation.json`, `releases/<v>/` for versions in the state (each must contain `release.json`), `releases/` if empty, its own lock, and the home only via `rmdir` when empty. It never deletes recursively at the home level.

**D8. Guard extension (minor)**
- New in `machine-local.mjs`, exported: `realDefaultRoots({env, platform, home})` and `insideRealDefault(path, opts)`.
- Roots, from both `process.env` and the OS profile directory: `%LOCALAPPDATA%\Kordrun`, `%LOCALAPPDATA%\Dayflow`, `$XDG_DATA_HOME/{kordrun,dayflow}`, the machine-file folder (`%APPDATA%\Kordrun`, `$XDG_CONFIG_HOME/kordrun`) and `~/.claude`.
- A path refuses when it equals a root or lies inside one (pathKey prefix plus separator).
- `collector.mjs` `refuseRealDefault` switches to the inside check.
- The CLI settings default is `<config home>/settings.json`. The `collector.mjs` CLI keeps its own default unchanged.

**D9. Plugin APIs (B4, Q4)**
- `replacePlugin` additionally takes `retiredName` (decided by the caller and written to the pending record before the rename).
- New `restorePlugin(configHome, {targetSourceHash, retiredName, fallbackArtifact})`.
- The owner's schema 1 personal copy is refused as `different-version`, not `plugin-unmanaged-version`. That reason remains only for a valid schema 2 copy whose hash is not in the state.

**D10. Unmanaged collector (minor, M5)**
`init` preflight refuses, before any change:
- `collector-unmanaged`: the install folder holds `install.json` or `app/` with no managed state.
- `collector-task-foreign`: a candidate task exists whose action does not point at our install folder.
- `collector-hook-mismatch`: the hook-resolved data folder differs.
- `collector-legacy-task`: a legacy task name exists (never queried under the guard).

## 2. Settled interfaces

All modules are ESM and use `node:` built-ins only. Errors are thrown as `KordrunError {reason, component, message}` (`tools/cli/errors.mjs`, owned by I1) unless a function returns an outcome.

**I1: `tools/cli/release.mjs`**
- `readManifest(pkgRoot) -> manifest | null`. Throws `release-manifest-invalid`.
- `computeSourceMap(root, fileList) -> Map<name, text>`, and `releaseHash(map) -> hex`.
- `verifyPackage(pkgRoot, {expectHash?}) -> {manifest, file_count}`. Reasons: `release-manifest-missing`, `release-manifest-invalid`, `missing-files`, `unowned-files`, `content-changed`, `release-mismatch`, plus plugin reasons from `verifyPlugin` on `claude-plugin/`.
- `stageRelease(pkgRoot, home, {tarball?}) -> {version, dir, manifest, unchanged}`. Writes `<home>/releases/<v>/{plugin/, collector/, release.json, kordrun-<v>.tgz?}` through `.staging-<uuid>` and a rename. `release.json` is written last. Idempotent: an existing copy is verified, otherwise `release-store-invalid`.
- `readRelease(home, version) -> {dir, manifest}`. Reasons: `release-not-retained`, `release-store-invalid`.
- `listReleases(home) -> [{version, release_hash, has_tarball}]`.
- `deleteRelease(home, version)`. Requires `release.json`.

**I1: `tools/cli/tar.mjs`**
- `readTarball(file, {expectSha256?}) -> {sha256, entries: Map<relName, Buffer>}`. Reasons: `tarball-too-large`, `tarball-sha256-mismatch`, `tarball-invalid`.
- `checkTarball(file, {expectSha256?}) -> {sha256, manifest}`. Also verifies file hashes and `release_hash`; reasons `release-manifest-missing`, `release-manifest-invalid`, `content-changed`, `missing-files`, `unowned-files`, `release-mismatch`.

**I1: `tools/cli/compat.mjs`**
- `COMPAT = {management_schema: 1, plugin_artifact_schema: 2, collector_install_schema: 1, collector_protocol: 1, collector_service: 'kordrun-agent-audit', audit_layouts: [1], node_min: 22}`.
- `checkCompatibility({candidate: manifest.compat, state|null, store: {layout_version|null, error_code|null}, collectorInstall: {schema|null}|null, nodeVersion}) -> {ok, refusals: [{component, reason, message}]}`. Pure.
- Reasons: `node-unsupported`, `management-schema-unsupported`, `incompatible-audit-layout`, `audit-store-unresolved`, `collector-install-schema-unsupported`.

**I1: `scripts/plugin-package.mjs`, new exports**
- `replacePlugin(artifact, configHome, {expectedSourceHash, retiredName}) -> {target, version, source_hash, previous_source_hash, unchanged, retired_deleted, leftover_staging}`.
- `removePlugin(configHome, {expectedSourceHash, retiredName}) -> {removed: true}`.
- `restorePlugin(configHome, {targetSourceHash, retiredName, fallbackArtifact}) -> {restored_source_hash}`.
- Reasons are the existing set plus `plugin-unmanaged-version`.

**I2: `tools/workflow/collector.mjs`**
- `collectorVersion(dir) -> '1.1.0+<hash12>'`. Throws code `collector-files-missing`.
- `installCollector(opts, deps) -> {code, outcome: 'installed'|'unchanged'|'upgraded'|'restored'|'restore-failed'|'refused', reason?, version, previous_version, healthy, restored_healthy, instance_id, started_at}`.
  - `opts` adds `requireService`, `expectedFiles` (name to sha256) and `managed: true`.
  - `deps` adds `checkpoint`.
- `uninstallCollector(opts, deps) -> {code, removed_tasks, telemetry_reverted, install_removed}`.
- `restoreInterruptedSwitch(installDir, deps) -> outcome`.

**I2: `tools/cli/state.mjs`**
- `defaultHome({env, platform, home})`, `resolveHome({flag, env}) -> {dir, source: 'flag'|'KORDRUN_HOME'|'default'}`.
- `readState(home) -> state | null`. Throws `state-invalid` or `management-schema-unsupported`.
- `writeState(home, state)`, by atomic replace.
- `withHomeLock(home, command, fn) -> Promise`. Throws `kordrun-locked`.

**I2: `tools/cli/lifecycle.mjs`**
- `init`, `update`, `rollback`, `remove`, `recover`: each `(ctx, deps) -> Result`.

**I2: `tools/cli/main.mjs`**
- `main(argv, deps) -> exit code`. `deps = {pkgRoot, env, platform, scheduler, probe, exec, now, out, err, waitMs, checkpoint}`.

**`kordrun-release.json`**
```json
{"schema_version":1,"kind":"kordrun-release","name":"kordrun","version":"0.3.0-dev.0.r<12hex>","base_version":"0.3.0-dev.0",
 "release_hash":"<64hex>","digest_algorithm":"canonical-lf-v1",
 "source_files":["<names in the source map>"],
 "files":{"<every packed file except this one>":"<sha256 of stored bytes>"},
 "compat":{...COMPAT},
 "plugin":{"dir":"claude-plugin","version":"<plugin version>","source_hash":"<64hex>","install_record_sha256":"<64hex>"},
 "collector":{"version":"1.1.0+<12hex>","files":{"collector.mjs":"<sha256>","...":"..."}}}
```

**`installation.json`**
```json
{"schema_version":1,"kind":"kordrun-installation","management_schema":1,"current":"<v>","previous":["<v>"],
 "releases":{"<v>":{"release_hash":"..","plugin_source_hash":"..","collector_version":"..","tarball":{"file":"kordrun-<v>.tgz","sha256":".."}|null,"staged_at":"ISO"}},
 "config_home":"<abs>","config_home_source":"flag|CLAUDE_CONFIG_DIR|default",
 "collector":{"install_dir":"<abs>","data_dir":"<abs>","port":0,"task_name":"..","task_candidates":["..",".."]}|null,
 "pending":null|{"id":"<uuid>","action":"init|update|rollback|remove","started_at":"ISO","from":"<v>|null","to":"<v>|null",
   "steps_done":["plugin-retired",...],"plugin":{"prev_source_hash":"..|null","target_source_hash":"..|null","retired_name":".kordrun-retired-<uuid>|null"},
   "collector":{"prev_version":"..|null","target_version":"..|null","marker":"install.previous.json|null"}},
 "history":[{"at":"ISO","action":"..","from":"..","to":"..","outcome":".."}]}
```

**Lock file**: `{"kind":"kordrun-home-lock","schema_version":1,"command":"update","pid":123,"process_space":{...lockProcessSpace()},"created_at":"ISO","token":"<uuid>"}`. The claim file has the same fields with `kind: "kordrun-home-lock-takeover"`.

**CLI result** (`--json`, exactly one object on stdout)
```json
{"kind":"kordrun-result","schema_version":1,"command":"update","ok":false,"exit":5,"outcome":"restored",
 "cli":{"version":"..|null","release_hash":"..|null","released":true},
 "active":{"version":"..","release_hash":".."}|null,
 "candidate":{"version":"..","release_hash":"..","plugin_source_hash":"..","collector_version":".."}|null,
 "components":{"plugin":{"state":"installed|absent|unchanged|replaced|restored|removed","version":"..","source_hash":".."}|null,
   "collector":{"state":"..","version":"..","task_name":"..","port":0,"healthy":true,"instance_id":"..","started_at":".."}|null},
 "recovered":null|{"action":"..","outcome":"recovered-finished|recovered-restored"},
 "changed":[".."],"refusals":[{"component":"release|compat|plugin|collector|state|guard|usage","reason":"..","message":".."}],
 "warnings":[{"reason":"..","message":".."}],"next":[".."]}
```

**Outcomes**: `checked`, `installed`, `unchanged`, `upgraded`, `rolled-back`, `restored`, `restore-failed`, `removed`, `recovered-finished`, `recovered-restored`, `refused`.

**Exit codes** (as R1, plus `recover`):
- 0: ok, unchanged, or compatible (`check`).
- 1: refused, nothing changed. Also an incompatible `check`, a lock refusal, `recovered` with nothing left to do but the requested action not run, and `pending-recovery`.
- 2: usage.
- 3: not installed.
- 4: installed but unhealthy.
- 5: failed, previous release restored and healthy.
- 6: restore failed or could not be verified.
- 7: unsupported platform.

**Full refusal reason list**

| Component | Reasons |
| --- | --- |
| usage | `usage` |
| release | `release-manifest-missing`, `release-manifest-invalid`, `release-mismatch`, `content-changed`, `missing-files`, `unowned-files`, `tarball-too-large`, `tarball-sha256-mismatch`, `tarball-invalid`, `tarball-release-differs`, `release-not-retained`, `release-store-invalid`, `no-previous-release` |
| compat | `node-unsupported`, `management-schema-unsupported`, `incompatible-audit-layout`, `audit-store-unresolved`, `collector-install-schema-unsupported` |
| state | `not-installed`, `state-invalid`, `use-update`, `use-rollback`, `pending-recovery`, `kordrun-locked` |
| plugin | `config-home-relative`, `not-managed`, `link-target`, `metadata-invalid`, `content-changed`, `unowned-files`, `missing-files`, `identity-mismatch`, `artifact-invalid`, `different-version`, `install-collision`, `plugin-unmanaged-version` |
| collector | `collector-legacy-task`, `collector-unmanaged`, `collector-task-foreign`, `collector-hook-mismatch`, `collector-port-busy`, `collector-stop-failed`, `collector-files-missing`, `collector-in-git-checkout`, `collector-unsupported-platform` (exit 7), `version-mismatch` (supervisor) |
| guard | `guard-default-location`, `guard-task-name`, `guard-port` |

Warnings: `cli-differs-from-active`, `no-retained-tarball`, `leftover-staging`, `leftover-retired`, `interrupted-switch`.

## 3. Updated acceptance criteria

Check types: F = fixture (in `npm test`, both hosted OSes), W = real isolated Windows service, T = tarball from an unrelated repository, L = WSL Linux, Hs = hosted package test, H = hosted CI, D = docs review.

| # | Criterion | Check |
| --- | --- | --- |
| AC-01 | The release pack gives the tarball and sidecar. Private, no lifecycle scripts or dependencies, `bin`. The file map from dry-run equals the manifest. No `docs/tasks`, local state, secrets, `dist` or `scripts/acceptance/`. | F, Hs, H |
| AC-02 | Same `release_hash` and `plugin_source_hash` for builds from a default Windows clone, a CRLF-forced Windows clone and a WSL clone. Tarball sha256 equality is recorded, not required (A2). | T, L |
| AC-03 | Offline prefix install. `version`, `verify --release-hash` and `check` pass. An edited installed file gives `content-changed`. A wrong hash gives `release-mismatch`. A wrong sha256 gives `tarball-sha256-mismatch`. Tests call `node <prefix>/node_modules/kordrun/bin/kordrun.mjs`, plus one shim run through a shell. | F, Hs, T, L |
| AC-04 | No checkout: build from a fresh clone, delete the clone, run from an unrelated repository. No path references the clone or the working checkout. | T |
| AC-05 | Incompatible versions are refused with exit 1 and identical before/after snapshots. Cases: audit layout 2, an unsupported `management_schema`, a legacy plugin (`different-version`), a legacy task, Node below 22, a corrupt candidate. T4 is refused **by `check`** before `npm install`, and `kordrun version` is unchanged. | F (all), T |
| AC-06 | First `init`: release staged and verified, plugin installed from the prebuilt artifact (`source_hash` equals the manifest), `DayflowTest-` task healthy with service `kordrun-agent-audit` at the expected version. Preflight refuses a hook/data mismatch before any change. | W+T, F |
| AC-07 | Repeated `init` reports `unchanged` and changes no hashes. A partial setup is completed. A different active release gives `use-update`. An unmanaged collector gives `collector-unmanaged`. | F, W+T |
| AC-08 | Foreign state is preserved: an isolated Claude directory with unrelated settings, `skills/other-plugin`, and a non-Kordrun `skills/kordrun` (refused `not-managed`). **Isolation snapshot (M3)** before and after the whole run: the `DayflowTokenCollector` definition from `/XML`, the `Dayflow\collector` subtree hash, the live store's `layout.json` and `projects/`, the owner's `~/.claude/skills/kordrun` tree hash and `~/.claude/settings.json` hash. | F, W+T |
| AC-09 | `project`, `status`, `doctor` and `service`: JSON and exit codes. `service` and `project` honor the lock. | F, W+T, L, Hs (project) |
| AC-10 | Successful upgrade. T1, T2 and T3 collector versions are asserted **distinct** (T2 and T3 change an `APP_FILES` file; B2). `check`, then `npm install -g --prefix`, then `update`: scheduler call order disable, stop, swap, recreate, enable, run. Healthy at T2 with a new `instance_id` and `started_at`. Plugin replaced. A second, unrelated `DayflowTest-` task untouched. T1 and its tarball retained. | W+T, F (order) |
| AC-11 | After the upgrade, the registered project records and reports an event: the installed plugin runtime `start` and `bind` report a registered store (A3), a synthetic OTLP POST, then `kordrun report` shows `api_request_count` of at least 1, with events from before the upgrade still counted. | W+T |
| AC-12 | T3 (collector exits at startup) gives `update` exit 5. T1 healthy, T1 plugin back, state unchanged, no leftovers, events still recordable. `next` holds the npm command for the retained T1 tarball. Running it restores `kordrun version` to T1 with no `cli-differs-from-active`. | W+T |
| AC-13 | Injected failures: stop fails (exit 1); rename, create or health fails (exit 5, restore call order asserted); restore fails (exit 6). Crash points `plugin-published`, `app-renamed` and `install-json-replaced` are recovered by `recover` into finish or restore-both. | F (real-process fixture, see section 4) |
| AC-14 | Rollback T2 to T1, with the CLI restored through the printed command. `--to` unknown gives `release-not-retained`. No previous release gives `no-previous-release`. An older CLI's `update` gives `use-rollback`. | W+T, F, L (plugin only) |
| AC-15 | `remove`: only the managed task, install folder, plugin, Kordrun-written home entries and Kordrun telemetry keys are removed. Data, layout, events and registrations remain, and a later `init` sees them. An edited plugin refuses the whole command. A fixture with the data folder inside the home keeps it. | W+T, F |
| AC-16 | F-05: CRLF/BOM and LF give the same id; a code change gives a different id; a missing file errors; invalid UTF-8 gives a different id; an edited installed app is reported; the supervisor refuses `version-mismatch` with a real process. | F, L |
| AC-17 | Step 6 refusals are kept and `plugin-install.test.mjs` passes unmodified. A rebuild from the installed package equals the release's `plugin_source_hash`. | F, Hs |
| AC-18 | The guard refuses defaults and paths inside real defaults (home, Claude directory, settings, install and data folders), non-`DayflowTest-` task names, and ports 4319 and 4320, for every command. | F |
| AC-19 | Hosted (narrowed, M9): pack, prefix install, `version`, `verify`, `check`, `init --no-collector`, `project`, `report`, `remove`. Update and rollback: fixtures on both hosted OSes and the WSL tarball run. | Hs, F, L |
| AC-20 | CI line `Kordrun release: version= release_hash= plugin_source_hash= tarball_sha256=` on both jobs with equal `release_hash`. Required checks pass on the final head. Test durations recorded within the 15-minute job timeout. | H |
| AC-21 | Docs (section 4). | D |
| AC-22 | Evidence labels each check as a real service or a fixture. | D |
| AC-23 | Concurrent lifecycle commands give `kordrun-locked`. A dead-owner lock in the same process space is taken over. A lock from another process space is refused. A refused preflight creates no home. | F |
| AC-24 | (M8) The evidence records the accepted `release_hash`. The final head's CI `release_hash` must equal it, otherwise the T and W runs are repeated. Audit-only commits leave it unchanged. | D+H |
| AC-25 | (M6) `init` from the `pack:local` tarball gives `release-manifest-missing`, and `version` reports `released: false`. | F, Hs |

## 4. Ownership and order

**I1: release, compatibility, plugin, package, CI, docs**
- `package.json`: version `0.3.0-dev.0`, `bin`, `files` adding `bin/`, `tools/cli/*.mjs` and `claude-plugin/` (stage only, since it is ignored in the checkout), scripts, and the test list including every test-writer file below.
- `scripts/release-pack.mjs`.
- `tools/cli/release.mjs`, `tools/cli/tar.mjs`, `tools/cli/compat.mjs`, `tools/cli/errors.mjs`.
- `scripts/plugin-package.mjs`: new exports only.
- `.github/workflows/workflow-tools.yml`.
- `tools/workflow/validate.mjs`, only if A4 fails.
- `.gitignore`, if `claude-plugin/` needs ignoring.

**I2: collector, guard, CLI orchestration**
- `tools/workflow/collector.mjs`.
- `tools/workflow/collector.test.mjs`: only the forced updates, including the `run --config` tests that use `1.0.0+test` and the health-failure cases that now restore.
- `tools/workflow/machine-local.mjs`: guard roots.
- `tools/cli/state.mjs`, `tools/cli/lifecycle.mjs`, `tools/cli/main.mjs`, `bin/kordrun.mjs`.

**T: tests and acceptance**
- `tests/kordrun-fixtures.mjs`: the real-process fixture. A fake scheduler whose `run` spawns `node <install>/app/collector.mjs run --config <install>/install.json`, tracks the processes, kills them in `t.after`, and injects `platform: 'win32'` and a stub `exec`.
- `tests/release.test.mjs`, `tests/tar-reader.test.mjs`, `tests/compat.test.mjs`, `tests/plugin-replace.test.mjs`, `tests/collector-version.test.mjs`, `tests/collector-upgrade.test.mjs`, `tests/kordrun-cli.test.mjs`, `tests/kordrun-recovery.test.mjs` (crash children), `tests/kordrun-guard.test.mjs`.
- `tests/package.test.mjs`, extended.
- `scripts/acceptance/step7-tarball.mjs`. npm `files` globs do not let `*` cross `/`, so `scripts/*.mjs` should not match subfolders. I could not run npm here, so AC-01 asserts that no `scripts/acceptance/` entry appears in the dry-run list.

**Order of work**
1. **Wave 1, in parallel.** I1 builds release, tar, compat, plugin exports, release-pack and the package changes. I2 builds the collector changes, guard, state and lock, coding against the section 2 signatures with local stubs. T writes the fixture helper, the tar, compat, version and guard tests, and the acceptance script skeleton.
2. **Wave 2.** I2's `lifecycle` and `main` integrate I1's modules once they land. T completes the CLI, recovery, upgrade and package tests. `npm run check` on Windows and WSL. I1 adds the CI step after the release-pack output is final.
3. **Wave 3, verification.** Freeze. T runs the acceptance build phase (fresh clone; T1 base `0.3.0-dev.0`; T2 base `.1` with an `APP_FILES` change; T3 base `.2` with a collector that exits on `run`; T4 with `audit_layouts: [2]`), then the Windows service mode and WSL portable mode. Records the evidence and `release_hash`. Then docs.

**Docs changed in wave 3** (drafted by I1 after I2's output shapes are final):
- `docs/USER_WORKFLOWS.md`: setup, check, upgrade, rollback including the CLI command, removal, the isolated trial with `KORDRUN_AUDIT_HOME` and `CLAUDE_CONFIG_DIR` together, the trust anchor, the plugin line difference, and the Q4 refusals.
- `docs/AGENT_AUDIT.md`: collector update, restore, F-05 and limits.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: step 7 checklist and the F-05 row.
- `README.md`, `AGENTS.md`, `CLAUDE.md`: kept consistent with each other.

## 5. Remaining risks and fallbacks

- **A2 (byte-identical tarballs across OSes).** Not required. `release_hash` is the cross-platform anchor, and the sidecar sha256 belongs to each build. The docs present the sha256 as identifying "this file" only.
- **A3 (plugin `start` and `bind` in a temporary repository with a local bare `origin`).** If start preconditions block it, the fallback is the **installed package's** `tools/workflow/agent-audit.mjs` `bind` on a hand-made task folder. The evidence records which path was used.
- **A6 (new): npm packing `claude-plugin/.claude-plugin/plugin.json` and its nested `package.json`.** AC-01's dry-run equality would catch a gap. Fallback: ship the artifact as one file, `claude-plugin.bundle.json` (a name-to-text map plus the install record), and materialize it at stage time, then run `verifyPlugin`. Interfaces are unchanged apart from `manifest.plugin.dir`.
- **A1 on Linux.** Confirmed on Windows only (evidence 001); the WSL and hosted package test confirm or fail it.
- **CI time.** Prefix installs and real-process fixtures add time. Durations are recorded. If the job nears 15 minutes, real-process upgrade cases move into one test file with shared setup. CI does not run them opt-in only.
- **Printed paths.** The CLI-rollback `next` command prints the retained tarball path, which may come from `KORDRUN_HOME`. This is an accepted exception to the "no environment-derived paths" rule, limited to `next`.
