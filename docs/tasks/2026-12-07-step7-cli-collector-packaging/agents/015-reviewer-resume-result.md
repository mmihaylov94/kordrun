# D015 result (W-reviewer, resumed): code review of S1

Saved by the coordinator from the completion notification text.

# D013 code review: step 7 snapshot S1 (096eac8)

I can't close the gate yet. I found no blockers. There are 4 major findings and 1 major unverified risk (CI duration), plus 10 minor findings. The `npm run check` results are not in, so nothing here is backed by a check run.

I had no shell, so I reviewed the S1 files as they are now against R1 and R2 and decisions 002 and 004. I did not review the diff line by line, and I could not confirm with git that `plugin-install.test.mjs` is unchanged.

## Blockers
None found.

## Major

**MA1. An update can leave the managed collector stopped and disabled while reporting "nothing changed".**
- **Where:** `tools/workflow/collector.mjs:984-995`. The task is disabled and the old collector is stopped. Then `removeTree(old)`, `removeTree(failedCopy)` and `writeJson(marker…)` run outside any try block, before the switch marker exists.
- **What happens:** if one of those throws (for example EPERM or EBUSY on a locked `app.old` on Windows, or the marker write failing), the error leaves `installCollector`. `lifecycle.mjs:748-752` turns it into `refused` with reason `collector-stop-failed`. Then `:755-771` restores the plugin, sets `pending = null`, records `refused` and exits 1. Nothing re-enables or restarts the task, and there is no marker or pending record for `recover` to use.
- **Same pattern elsewhere:** `initForward`, `lifecycle.mjs:599-603`.
- **Fix:**
  - Write the marker before any cleanup, and move the post-stop steps into the try block that ends in `restoreFromMarker`. Or catch any error after the stop and re-enable and run the previous task.
  - In `lifecycle.mjs`, when `installCollector` throws, keep the pending record and return `restore-failed` with `kordrun recover`. Or call `restoreInterruptedSwitch` and `ensureCollectorRunning` before clearing it.
  - Add a fault test for this window.

**MA2. `remove` can recursively delete the Kordrun home, the audit data or the Claude directory.**
- **Where:** `uninstallCollector` deletes the install folder recursively whenever `install.json` or `app/` exists (`collector.mjs:1429-1436`). Nothing checks how the locations overlap: `collectorLocations` (`lifecycle.mjs:178-204`) and `collectorPreflight` (`:295-322`) only look for an existing `install.json` or `app/`.
- **What it allows:**
  - `--install-dir` equal to the home: `remove` deletes the home recursively, including `installation.json`, `releases/` and any data folder inside it.
  - A data folder inside the install folder: events and registrations are deleted.
  - An install folder equal to the Claude directory: the Claude directory is deleted.
- **Why it matters:** this breaks the brief's rule that `remove` never deletes data or recursively deletes the home.
- **Fix:**
  - In the init preflight, refuse (for example with a new reason `collector-location-overlap`) when the install folder equals, contains or lies inside the home, the data folder or the Claude directory.
  - As a second safeguard, have `uninstallCollector` refuse the recursive delete when the data folder or a `layout.json` lies inside the install folder.
  - Add fixture tests.

**MA3. `check` does not check the installed plugin or collector, so a passing `check` can still be followed by a refused `update` after npm has replaced the CLI.**
- **Where:** `lifecycle.mjs:1143-1160` passes only the state, store layout and `install.json` schema to `checkCompatibility`.
- **What is never checked:**
  - `compat.mjs:37-80` takes no plugin input.
  - `plugin_artifact_schema`, `collector_protocol` and `collector_service` are declared but never checked.
- **What `check` misses:** a schema 1 personal plugin (`different-version`), an unrecorded or edited `skills/kordrun`, or a foreign task. In each case `check` exits 0, but `update` refuses afterwards in `switchPreflight` (`:683-703`).
- **Why it matters:** request item 1 names the plugin and collector explicitly, and R2 D1 says `check` runs against the plugin and collector.
- **Fix:** `check` already receives `deps` (`main.mjs:154`).
  - With a state: run the read-only part of `switchPreflight` against `checked.manifest`, adding the hook check.
  - Without a state: run the `initPreflight` plugin inspection.
  - Add a fixture and an acceptance case where a legacy plugin is refused by `check` before `npm install`.

**MA4. `collector.mjs status` now wrongly says every older install refuses to start.**
- **Where:** `collector.mjs:1085-1092` recomputes the app version with the new `1.1.0` algorithm and compares it with `install.json`.
- **What happens:** every install made before F-05 records a `1.0.0+…` version. That includes the live `DayflowTokenCollector` copy, which runs old code with no version check. All of them now report `app_changed: true` and the note "…the collector refuses to start (version-mismatch). Reinstall it."
- **Why it matters:** the note is false, and reinstalling the legacy collector is refused by design. The exit code is unchanged, so this only affects the diagnostic, but it is a regression in existing `status` output for the owner's live collector.
- **Fix:** compare only when the version starts with `COLLECTOR_BASE_VERSION + '+'`. For `1.0.0+` set `app_changed: null` with an "install predates F-05; not checked" note. Add a `collector.test` case.

**MA5 (risk, not verified). The CI job may not fit its 15-minute timeout.**
- **Local timings:** D012 ran the three heavy files sequentially in 519.6 s, and D010 in about 885 s.
- **What adds to it in CI:**
  - `npm test` runs them alongside about 35 other files on 4-vCPU runners.
  - Each test process builds its own T1, T2 and T3 releases through npm pack (cached per process only).
  - The workflow then runs `release:pack` again.
- **Fix:** record per-file durations from Windows, WSL and the hosted run before closing. If it runs close to the limit, share release builds across files (a cache keyed by the source fingerprint) or cut back the real-process cases.

## Minor

1. **Unbound manifest fields (I1's limitation).** My judgement: this does not defeat "check compatibility before changing the installation" for the managed components.
   - **Why the managed components are safe:** after `npm install`, `verifyPackage` on the CLI's own package compares `compat` with `COMPAT` and recomputes the collector version (`release.mjs:265-270`). `stageRelease` rebuilds the plugin from the sources before any pending record (`:256-264`, `:389`), and `installCollector` checks the version against the manifest (`collector.mjs:892-893`).
   - **What remains:** builds are compared across machines by `release_hash` only, since tarball sha256 differs per build. So a manifest-only edit to `compat` can pass `check`, npm then replaces the CLI, and the genuine CLI refuses every command until the old CLI is reinstalled.
   - **Smallest fix:** add a synthetic source-map entry holding stable JSON of `{compat, collector_version}`, computed in `release-pack`, `verifyPackage` and `checkTarball`. The plugin cannot be included, because its version embeds the hash. Also recompute the collector version from the tarball entries in `checkTarball`, and add `check --release-hash H`.
2. **`init` breaks the exit 1 contract.** When the collector fails after the plugin was installed, `init` still exits 1 "refused, nothing changed" (`lifecycle.mjs:606-616`), even though `changed` includes the plugin and `current` is set. Also, any thrown error is labelled `collector-stop-failed` (`:602`, `:751`).
   - **Fix:** use a distinct outcome or exit code, and a `collector-install-failed` or `collector-switch-failed` reason.
3. **Absolute paths leak into messages.**
   - Error text from `messageOf(error)` and raw `error.message` reaches the refusal messages (`collector.mjs:705`, `:788`, `:1021`, `:1031`; `lifecycle.mjs:602`, `:751`).
   - `project` refusals pass collector error text through unfiltered (`lifecycle.mjs:1341`), and `project` output prints the data folder path (`collector.mjs:1311`, printed at `main.mjs:93`).
   - **Fix:** apply `redact` to every refusal and warning message in `main.mjs`'s output step, leaving `next` alone.
4. **`update` and `rollback` skip checks that `installCollector` applies later.** The hook mismatch, legacy task and git checkout checks (`collector.mjs:874-895`) are not in `switchPreflight`, so the plugin is replaced first and then put back.
   - **Fix:** add these checks to `switchPreflight`.
5. **`init --tarball` is checked too late.** It is not verified in the read-only preflight (`lifecycle.mjs:530-544`; `update` does this at `:809-812`), so a bad tarball creates the home, takes the lock and writes a pending state before undoing it (`:561-571`).
   - **Fix:** run `checkTarball` and the `release_hash` comparison in `initPreflight`.
6. **`report --data-dir` is accepted but ignored.** The flag is listed at `main.mjs:35` and only guard-checked; the runtime reads the store from the environment (`lifecycle.mjs:1376-1389`).
   - **Fix:** reject the flag, or pass it into the environment overlay.
7. **`verify --tarball F --release-hash H` silently ignores the hash** (`lifecycle.mjs:1130-1135`).
   - **Fix:** make the combination a usage error, or compare the hash.
8. **Test quality.**
   - `collector-upgrade.test.mjs:211` has a disjunction that passes whenever `recovered !== null`, and `'recovered'` is not a real outcome.
   - `--wait-seconds 10` (`:14`) also limits the restored collector's health wait (`collector.mjs:781`), so a slow start under parallel Windows load gives exit 6 and a flaky test.
   - **Fix:** tighten the assertion, and use a separate, longer restore wait.
9. **Future algorithm change could break rollback.** `rollback` recomputes the retained collector version with the running CLI's algorithm (`collector.mjs:892-893`), which contradicts I1's note that rollback is safe from algorithm changes. It is harmless today; document it with F-05.
10. **Restore during recovery leaves the candidate release behind.** The restore path in recovery doesn't prune (`lifecycle.mjs:1056-1060`), so the candidate stays in the store and state until a later prune.

## Checked and found sound
- **Tar reader** (`tools/cli/tar.mjs`): size limits of 64 MiB packed and 256 MiB unpacked; refuses absolute paths, `..`, backslashes, NUL, entries outside `package/`, duplicates and non-file entry types; works in memory only.
- **Stopping:** only the managed instance is stopped, and only verified PIDs are killed (`collector.mjs:506-555`).
- **Switch and restore order:** matches R2 D2.
- **Home lock and takeover:** behave as specified (`state.mjs`).
- **Home deletion:** `remove` itself only calls `rmdir` on the home (MA2 is the exception).
- **Package:** `private: true`, no lifecycle scripts, enforced by `release-pack.mjs:62-75`.
- **CI step:** release line and sidecar cross-check are correct.
- **Test fixtures:** the fake scheduler refuses non-`DayflowTest-` task names, and processes are killed only by tracked PID.

## Not reviewed (budget)
- `tests/kordrun-guard.test.mjs`, plus `kordrun-cli`, `kordrun-recovery`, `release`, `tar-reader`, `compat`, `plugin-replace`, `collector-version` and `package` tests in depth. I did not confirm that the crash points `plugin-published`, `app-renamed` and `install-json-replaced` are each exercised; a grep showed only `collector-stopped` explicitly, and they may be parameterised.
- `scripts/acceptance/step7-tarball.mjs`.
- The `collector.test.mjs` changes, `collector-windows.mjs`, and the rest of `machine-local.mjs` beyond the guard roots.
- `plugin-package.mjs` outside the managed functions, and `.gitattributes` / `.gitignore`.
- Docs, which are D014's scope.

**Gate condition:** please send the `npm run check` results for Windows and WSL, with counts and per-file durations.
