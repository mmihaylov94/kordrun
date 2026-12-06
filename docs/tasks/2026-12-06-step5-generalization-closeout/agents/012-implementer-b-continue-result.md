Actual result of D012 (W-impl-b resume), as returned in the completion notification (one harness
entity `&lt;` restored to `<`). Usage reported: 104 tool uses, 1182171 ms (cumulative).

---

Workstream B is complete for P1. All the scoped tests I own pass. Nothing is committed and no real service, port or store was touched.

**Decision for J1:** `plugin-runtime.mjs` (A's file) still hardcodes `.dayflow/agent-audit` in several places. Until A switches it to `projectStoreDir(root)`, the runtime and the hook can pick different project stores.

## Test results

| Command | Result |
|---|---|
| `DAYFLOW_REQUIRE_OVERRIDES=1 node --test tools/workflow/collector.test.mjs tools/workflow/collector-lifecycle.test.mjs` | 139 tests, 137 pass, 0 fail, 2 skipped (the opt-in real-scheduler lifecycle tests) |
| `node --test tools/workflow/agent-audit.test.mjs tests/config-loader.test.mjs` | 434 tests, 432 pass, 0 fail, 2 skipped |
| `npm run test:package` | 1 pass |
| Baseline before my changes, same owned files | 557 tests, 553 pass, 4 skipped |

T's `tests/machine-local.test.mjs` run against my module: 14 of 16 pass. The two failures look like mistakes in T's expectations, so I did not change my code for them:
- **ML-05, row "flag over env, file and default":** the machine file in that row sets `claude_executable` and nothing higher sets it, so file-tier precedence gives the file's value. The test expects `null`; its other rows do expect the file value.
- **ML-06, row "default":** the test expects a default-tier value in `applied_overrides`. The existing loader rule F-10, pinned by the M-01 golden test, says default values never become applied overrides; they appear only in `sources`.

## Changed files

All under `c:/Users/mmiha/Programming/kordrun/`:
- New: `tools/workflow/machine-local.mjs`
- Modified: `tools/workflow/agent-audit.mjs`, `audit-report.mjs`, `audit-store.mjs` (a comment only), `collector.mjs`, `collector-windows.mjs`, `config-loader.mjs`
- Tests modified: `tools/workflow/agent-audit.test.mjs`, `tools/workflow/collector.test.mjs`, `tests/config-loader.test.mjs`, `tests/package.test.mjs`
- `scripts/plugin-package.mjs`: added `machine-local.mjs` and `ci-inventory.mjs` to the plugin's file list.

Left unchanged:
- `package.json`: its `tools/workflow/*.mjs` pattern already packs both new modules.
- `claude-settings.mjs`: it has no Dayflow names.
- `config-json.mjs`: no change was needed.
- `collector-lifecycle.test.mjs`: it still passes as it is.

## Exports as built

**`machine-local.mjs`** imports only `node:*` modules and `config-json.mjs`.
- Constants:
  - `POINTERS` and `ENV_NAMES` exactly as pinned.
  - `FLAG_NAMES`, `GUARD_NAMES`, `MACHINE_FILE_ENV`, `FILE_SOURCE`.
  - `STORE_CONFLICT`, `STORE_SPLIT`, `MACHINE_INVALID`, and `STORE_ERROR_CODES` (the three codes callers must pass on rather than fall back from).
- `requireOverridesGuard(env)`: true if either guard variable is `'1'`.
- `machineFileLocation({ platform, env, home })` returns a path string. A relative `KORDRUN_MACHINE_FILE` throws `ERR_KORDRUN_MACHINE_INVALID`.
- `readMachineFile(path, { repositoryRoot, platform })` returns `{ present, entries, diagnostics }`. It uses the planned diagnostic codes.
  - Project-config keys are reported as `machine.layer-forbidden`; other unknown keys as `machine.unknown-key`.
  - A file with any error returns no entries.
  - `platform` is an extra optional parameter.
- `resolveMachineLocal({ platform, env, home, flags, repositoryRoot, defaults, machineFile })` returns `{ values, sources, diagnostics, warnings, loaderInput }` and never throws. Under the guard, defaults are ignored and the file is read only when its location is given explicitly.
- `resolveAuditDataDir({ platform, env, home, flags, machineFile, repositoryRoot })` returns `{ dir, source, legacy: { dir, source, exists }, warnings }`. It throws the three coded errors (each with `.diagnostics`), applies the split check, and always validates the machine file when it is consulted at all.
- Extra exports: `resolveMachineDir(pointer, opts)` for the collector directory, `selectDefault`, `defaultLocations`, `machineDefaults`, `machinePathKey`, `nativeAbsolute`.

**`agent-audit.mjs`**
- `LEGACY_PROJECT_STORE`, `PROJECT_STORE`, `SERVICE = 'kordrun-agent-audit'`, `SERVICE_IDENTITIES`.
- `projectStoreDir(root)` returns `{ dir, label }`; both stores present throws `ERR_KORDRUN_STORE_CONFLICT`.
- `writeEvent`, `readEvents`, `readBindings`, `bindTask` and `startServer` take an optional `storeDir` (repository-relative and validated).
- `userStoreDir(env, { platform, home, machineFile })` wraps `resolveAuditDataDir`.
- The hook and `bind` commands pass the three coded errors through instead of falling back. User messages now say "Kordrun audit:".

**Other modules**
- `audit-report.mjs`: `collectSources`, `exportReport` and `exportSaved` accept `storeDir`. Reports go to `<store>/reports`. `main()` resolves the user store through `userStoreDir`, so coded errors stop the export; `--saved` skips that step.
- `collector.mjs`:
  - `hookDataDir(env)` returns a directory, `null`, or `{ error: code }`. The mismatch messages name both `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME`.
  - `install` refuses on a mismatch, on a coded error, or when a legacy-named task exists. The legacy names come from `opts.legacyCandidates`, which defaults to `[]` under the guard so real names are never queried.
  - Health checks accept both service identities. The CLI resolves locations through `machine-local`, and the guard check reads either variable everywhere.
  - The installed app files now include `machine-local.mjs` and `config-json.mjs`.
- `collector-windows.mjs`: `LEGACY_TASK_NAMES` holds the two Dayflow task names; `candidateTaskNames()` now defaults to the Kordrun names. The `DayflowTest-` test prefix is unchanged.
- `config-loader.mjs`:
  - Reads the `KORDRUN_*` names before the `DAYFLOW_*` ones for all three pointers, including `KORDRUN_CLAUDE_EXECUTABLE` and `DAYFLOW_CLAUDE_BIN`.
  - Two equal values use the `KORDRUN_*` label; different values are `machine.env-conflict`.
  - Source labels follow one fixed order.
  - `defaultMachineLocal` still returns the legacy Dayflow default.

## Deviations
- **Static import on the hook path:** `agent-audit.mjs` now imports `machine-local.mjs` directly, because `userStoreDir` has to be synchronous. I relaxed the old collector test that forbade this; it now pins that the only allowed imports are `machine-local.mjs` and `config-json.mjs`.
- **Retained names:** the internal control header and test prefix keep their Dayflow names, so new commands can still talk to existing installs.

## Changes A must make at J1
1. **`plugin-runtime.mjs` store paths:** replace the hardcoded `.dayflow/agent-audit` at `:134`, `:141` and `:147` with `projectStoreDir(root).dir`, and exclude both `/.kordrun/` and `/.dayflow/` in `prepare`.
2. **`plugin-runtime.mjs` hook and bind:**
   - `existingStore()` and `captureHook` should pass through errors whose code is in `STORE_ERROR_CODES`.
   - Pass `{ storeDir }` to `readBindings`, `writeEvent` and `bindTask`.
   - `userStoreDir` errors now carry codes, where it used to return `null`.
3. **`project-context.mjs`:** `loadProject` should pass `resolveMachineLocal({ ..., repositoryRoot: root, defaults: machineDefaults(...) }).loaderInput` to the loader. A must decide whether resolver diagnostics stop the command. Also update the `UNMIGRATED` entries at `:329-330`.
4. **`start-task.mjs`:** `launchSpec` should take `claudeExecutable` from `/machine/claude_executable`. A relative `DAYFLOW_CLAUDE_BIN` is now `machine.not-absolute`.
5. **Shared tests:**
   - `tests/plugin.test.mjs:60` copies a fixed file list to build the plugin; add `machine-local.mjs` and `ci-inventory.mjs` or that test fails.
   - `tests/runtime-fixtures.mjs` and `tests/plugin.test.mjs` should also clear `KORDRUN_*` variables.
   - Check any shared tests that assume `.dayflow/agent-audit` or the `dayflow-agent-audit` health identity.
6. **`package.json` test script:** add T's new test files once they all exist (I left them out because missing files would break `npm test`).
7. **T's tests:** ask T to fix the ML-05 and ML-06 expectations above.

**Other notes:**
- This checkout has `.dayflow/agent-audit`, so it keeps using the legacy project store.
- `.kordrun/` currently holds someone else's scratch files (`a-fix.test.mjs`, `a-fix1.py`). There is no `.kordrun/agent-audit` in it, so there is no store conflict.
