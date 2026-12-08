# D003 critic result (resumed W-critic)

Saved by the coordinator from the completion notification text. The harness marked the output as matching an
instruction-shaped pattern and neutralized `<` as `&lt;`; the angle brackets are restored below. The content is a
plan critique; no directive in it was followed except as a finding.

# D002 plan critique: step 7 CLI and collector packaging

The plan covers all five request items, but four gaps have to be fixed before implementation:
- **Compatibility check timing:** with npm owning the CLI, the check runs only after `npm install -g` has already replaced the CLI.
- **Upgrade test release (T2):** a T2 that only bumps the version never actually switches the collector.
- **Interrupted switch:** recovery covers the collector but not the plugin.
- **Switch order:** the managed task stays enabled while it is being switched.

Paths are relative to `c:\Users\mmiha\Programming\kordrun`. "planner" means `docs\tasks\2026-12-07-step7-cli-collector-packaging\agents\001-planner-result.md`.

## Blockers

**B1. Compatibility is checked after the CLI has already changed (request item 1).**
- **Evidence:** planner:59 says the user runs `npm install -g <tgz>`; planner:67 says `update` applies the running CLI's own release; planner:114-121 runs compatibility inside `update`. So the T4 "incompatible" tarball in AC-05 (planner:216) only gets refused after npm has installed it as the CLI. The request says "before changing the installation". On first install, `kordrun verify --tarball` (planner:53) cannot run because there is no CLI yet.
- **Fix:**
  - Add a pre-install command run by the current CLI, e.g. `kordrun check <tgz> --sha256 H`. It verifies the bytes, reads `package/kordrun-release.json` from the tarball (node:zlib plus a small tar reader) and runs `checkCompatibility` against `installation.json`, the store, the plugin and the collector.
  - The documented upgrade order becomes check, then `npm install -g`, then `kordrun update`.
  - AC-05/T: T4 is refused by `check` and `kordrun version` is unchanged.
  - For first install, document `Get-FileHash` / `sha256sum` against the sidecar or the CI line.

**B2. With a T2 that only bumps the version, the collector is never switched (AC-10 cannot be shown).**
- **Evidence:** `collectorVersion` hashes only `APP_FILES` (tools\workflow\collector.mjs:33, 61-69). `install()` short-circuits on the same version with no stop or restart (collector.mjs:708-719). Planner:271 defines T2 as a "version bump". With equal versions, health also cannot tell the old instance from the new one.
- **Fix:**
  - T2 (and T3) must change an `APP_FILES` file, as `sourceCopy` does in tools\workflow\collector.test.mjs:2714-2719.
  - Assert that the collector versions of T1, T2 and T3 all differ.
  - After the switch, also assert a new `instance_id` and `started_at`.

**B3. The switch keeps the task enabled while it stops and swaps the code.**
- **Evidence:** Test tasks repeat every 5 minutes (collector.mjs:632) and use IgnoreNew (tools\workflow\collector-windows.mjs:98). `stop` and `uninstall` disable before stopping (collector.mjs:1195, 1095); `install` does not (collector.mjs:725-731). Planner 2.6 steps 3-7 copy the `install()` order. So the scheduler can relaunch the old or failed copy between the stop and the renames, or during the restore.
- **Fix:**
  - Switch order: disable, verified stop, swap, recreate, enable, run.
  - Restore order: disable, verified stop, swap back, enable, run.
  - In AC-13, assert the order of the fake scheduler's calls.

**B4. Interrupted-switch recovery covers only the collector.**
- **Evidence:** The marker is `install.previous.json` only (planner:101, 112). `update` replaces the plugin before switching the collector (planner:118-121). The `.kordrun-retired-<uuid>` folder is returned but never recorded (planner:133-138). A crash after the plugin replace leaves the new plugin installed while `installation.json` still names the old release, with an untracked retired copy.
- **Fix:**
  - Before the first change, atomically write a `pending` record into `installation.json`: `{action, from, to, plugin_prev_source_hash, retired_path}`.
  - Recovery reconciles both components from the release store. If the target collector is healthy and the plugin verifies at the target, finish the change; otherwise restore both.
  - Add AC-13 cases: crash after the plugin replace, after the `app` rename, and after the `install.json` replace.

## Major

**M1. Rollback is not to a "known prior release" for the CLI.**
- **Evidence:** After `rollback`, or after an exit-5 recovery, the CLI stays at the newer or failed release (T3) (planner:67-68, 125-129, AC-12/14). The store keeps the collector and plugin but not the tarball, so `npm install -g <old tgz>` depends on the user still having it.
- **Fix:**
  - Have `init` and `update` accept `--tarball <path>` and copy the verified tarball into `<home>/releases/<v>/`.
  - `rollback` and exit 5 print the exact `npm install -g` command for the stored file.
  - AC-12 and AC-14 include restoring the CLI, with `kordrun version` back at T1 and no `cli-differs-from-active` warning.
  - Define what an older CLI's `update` does over a newer active release (for example, refuse with `use-rollback`).

**M2. The plugin identity inside a release is ambiguous.**
- **Evidence:** `buildPlugin` embeds the root `package.json` version in the artifact (scripts\plugin-package.mjs:198-201), so `source_hash` depends on the package version. `release-pack` rewrites the version to `<base>.<hash12>` after hashing (planner:45). A plugin built from the installed package therefore differs from one built at the base version or in CI (.github\workflows\workflow-tools.yml:61-75). `replacePlugin({expectedSourceHash})` would then fail.
- **Fix:**
  - State that the plugin is built in the stage after the version is set, or prebuilt and shipped in the tarball.
  - Record that `source_hash` in `kordrun-release.json`.
  - Add a fixture test: the installed tarball's build `source_hash` equals the release's plugin `source_hash`.
  - Document whether the CI plugin line is expected to differ.

**M3. The `%LOCALAPPDATA%\Dayflow` tree hash check (AC-08) cannot pass.**
- **Evidence:** That tree holds the live store `Dayflow\agent-audit` (tools\workflow\machine-local.mjs:182-189). It changes with every live Claude session, including the coordinator's own. The existing real test only compares existence (tools\workflow\collector-lifecycle.test.mjs:657).
- **Fix:**
  - Hash only the `Dayflow\collector` install subtree.
  - Compare the `DayflowTokenCollector` task definition from `/XML`, not its run state or last result.
  - For the data folder, compare only `layout.json` and `projects/`.

**M4. The fixture claims do not match the existing pattern.**
- **Evidence:** Planner:203 says "real supervisor processes with the existing fake scheduler (the fakeWorld pattern)". But fakeWorld's health is an in-process fake that reports whatever `world.version` is (collector.test.mjs:2618-2639). It cannot prove a `version-mismatch` refusal or that health reflects the running code. Separately, existing `run --config` tests use version `1.0.0+test` (collector.test.mjs:2346, 2388); the new supervisor check will break them.
- **Fix:**
  - Specify a new fixture: the fake scheduler's `run` spawns `node <install>/app/collector.mjs run --config <install>/install.json`, tracks the processes and kills them in `t.after`. It injects `platform: 'win32'` and a stub `exec` so it also runs on Linux.
  - Assign the updates to those two tests to I2.

**M5. Isolated runs must keep the data folder and hook resolution aligned.**
- **Evidence:** `install` refuses when hooks would not find the data folder (collector.mjs:672-679). `bind` uses `userStoreDir()` from the environment (tools\workflow\plugin-runtime.mjs:446-448). Without a matching store it reports `token_capture: 'unavailable…'` (plugin-runtime.mjs:462), so AC-11 would count 0 events.
- **Fix:**
  - `init` preflight refuses on a mismatch before changing anything.
  - Trial docs and acceptance set `KORDRUN_AUDIT_HOME` and `CLAUDE_CONFIG_DIR` consistently.
  - AC-11 asserts `bind` reports `registered`.

**M6. The behavior without a release manifest is undefined.**
- **Evidence:** `pack:local` stays unchanged (planner:49), but `bin` is added, so that tarball also installs a `kordrun` command without `kordrun-release.json`. The checkout and the in-process CLI tests have no manifest either.
- **Fix:**
  - Mutating commands refuse with `release-manifest-missing`; `version` reports the build as unreleased.
  - `main(argv, deps)` takes a `release` or `pkgRoot` dependency so fixtures use a staged release.
  - The package test asserts that `init` from the `pack:local` tarball refuses.

**M7. Locking and home handling.**
- **Evidence:**
  - The lock is taken before preflight (planner:115, 143), which contradicts "a failed preflight leaves no files". The default home `%LOCALAPPDATA%\Kordrun` would be created on the real account even when `init` refuses.
  - With no takeover (planner:66), a stale lock blocks interrupted-switch recovery indefinitely.
  - The default home is the parent of the default data folder `Kordrun\agent-audit` (machine-local.mjs:188).
- **Fix:**
  - Run read-only preflight before creating the home or the lock.
  - The lock records the process ID and start time; takeover is allowed only when that process is verified dead.
  - `service` and `project` also take the lock.
  - AC-15 adds a case with the data folder inside the home, proving `remove` never deletes the home recursively.

**M8. Acceptance must tie to the delivered tarball.**
- **Evidence:** AC-04 builds from "the freeze commit" (planner:215); any later code change makes the tested tarball differ from what ships.
- **Fix:** Evidence records `release_hash`. The `release_hash` in the final head's CI line must equal the accepted one; otherwise re-run the T and W acceptance. Audit-only commits do not change it, because `docs/tasks` is not packaged.

**M9. Hosted Linux coverage is overstated.**
- **Evidence:** AC-19 claims "plugin-only update and rollback" on hosted CI via the package test (planner:230). The package test builds only one tarball (tests\package.test.mjs:28).
- **Fix:** Either build a second release in the package test, or limit the hosted claim to pack, install, `version`, `verify`, `init --no-collector`, `project`, `report` and `remove`, with update and rollback covered in WSL only.

## Minor

- **Guard coverage.** `realDefaultKeys` contains only the default install and data folders and `~/.claude/settings.json`, as exact matches (collector.mjs:902-918). It lacks the Kordrun home and `~/.claude`, and paths inside those defaults are not refused. The settings default comes from the home folder, not the Claude directory (collector.mjs:971). Fix: add a shared guard covering the home and the Claude directory, refuse paths inside real defaults, and derive the settings default from `--config-home`.
- **Q4 wording.** The owner's personal plugin is schema 1 (clarification Q4), so the refusal is `different-version` (plugin-package.mjs:289, 377-378), not `plugin-unmanaged-version` (planner:301). Correct the docs and AC-08.
- **Health check.** `waitHealthy` does not check `service` (collector.mjs:637-646), and `SERVICE_IDENTITIES` also accepts the legacy Dayflow identity (tools\workflow\agent-audit.mjs:18). For managed installs, require `kordrun-agent-audit`.
- **Windows renames.** The collector uses a plain `renameSync` (collector.mjs:731-733). Reuse the retry on EPERM/EACCES/EBUSY that the plugin installer already has (plugin-package.mjs:~135-143).
- **Shims and npm isolation (unverified on CI).** Spawning `kordrun.cmd` without a shell fails on current Node. Call `node <prefix>/node_modules/kordrun/bin/kordrun.mjs`, and test the shim once through a shell. Reuse the isolated npm cache, user config and registry settings (tests\package.test.mjs:19-22) and always pass `--prefix`.
- **Release file map.** npm always packs `package.json`, README and LICENSE regardless of `files`. Derive the map from `npm pack --dry-run --json` of the stage.
- **Version string.** `<base>.<hash12>` produces an invalid semver identifier when the 12 hex characters are all digits with a leading zero (rare). Add a letter prefix, e.g. `r<hash12>`.
- **Existing collector install.** If the install folder holds an install from `collector.mjs install` with no `installation.json`, `init` behavior is undefined. Suggest refusing with `collector-unmanaged`.
- **CI time.** The job timeout is 15 minutes (workflow-tools.yml:23). Record test durations after adding prefix installs and real-process fixtures.
- **Ownership.**
  - Owners are disjoint, except that no one owns `validate.mjs` if A4 fails.
  - I1's docs depend on I2's final output shapes; sequence them.
  - The A3 fallback must use the installed package's `agent-audit.mjs`, not the checkout.

## Not verified

- A1 (offline `npm install -g --prefix` and shims), A2 (byte-identical tarballs) and A3 (`start` in a temp repo with a local bare origin) were not tested.
- I did not read `claude-settings.mjs`, `USER_WORKFLOWS.md`, the `LAYOUT_VERSION` handling in `audit-store.mjs`, or how `report` counts events.
- The Node shim behavior is from my knowledge, not run.
