# D009 result (W-impl-collector, resumed)

Saved by the coordinator from the completion notification text (the harness reported the agent "waiting on its own
background work"; this is the report it returned).

I finished the slice. The brief's targeted tests pass (169 of 169), and the update, rollback, restore and crash-recovery paths all worked in temp fixture worlds with an injected scheduler. No existing test assertion was changed, and nothing is committed or published.

## Files changed
- `tools\workflow\collector.mjs`: all the collector items in the brief, plus helpers.
  - Version identity with base 1.1.0 (F-05); a missing file throws `collector-files-missing`.
  - The supervisor's `run --config` refuses with `version-mismatch` when the files on disk don't match the recorded version.
  - `installCollector` follows the R2 D2 switch and restore order, retries renames, and calls `checkpoint` at the D3 crash points. `install()` is kept as a wrapper.
  - `uninstallCollector` is extracted from `uninstallCommand`, and `restoreInterruptedSwitch` is new.
  - The register warning now depends on whether a managed plugin exists (R1 2.10), and `refuseRealDefault` now refuses any path inside a real default location (D8).
  - Also new: `COLLECTOR_APP_FILES` (which the I1 release packer imports), `ensureCollectorRunning`, environment threading through `main` via `deps.env`, and new `status` fields (`app_version`, `app_changed`, `interrupted_switch`).
- `tools\workflow\machine-local.mjs`: `realDefaultRoots` and `insideRealDefault`.
- `tools\cli\state.mjs` (new): home resolution, `installation.json` reading and writing (including `pending`), and the D7 home lock with stale-lock takeover.
- `tools\cli\lifecycle.mjs` (new): all the CLI commands.
  - Read-only preflight, two-component recovery and `recover` (D3), `--tarball` retention and the npm `next` command (D4), no-manifest behaviour (D6) and the D10 refusals.
  - Release pruning (current plus 2 previous) and the exit-code mapping.
  - `report` goes through the plugin-runtime `main`; `project`, `service` and `telemetry` reuse the collector commands.
- `tools\cli\main.mjs` (new): `main(argv, deps)` with argument parsing, a per-command flag table, one JSON object for `--json`, text output, and path redaction in messages.
- `bin\kordrun.mjs` (new): the entry point.

I did not touch any I1 file, `tests/*`, docs, `package.json`, CI or `task-record.mjs`.

## Changed existing assertions
None. `git diff` on `tools\workflow\collector.test.mjs` is empty.

One test now takes a different path but still passes: the upgrade health-failure test near line 2757. Because the switch is now a real switch with restore, a failed health check restores the previous version. The fake reports the failing version for the restore too, so the run now ends `restore-failed` (exit 6). `install()` maps that to the same error exit the test expects, at a cost of about 8 extra seconds.

## Verification
- `node --test tools/workflow/collector.test.mjs tests/machine-local.test.mjs tests/rename-compat.test.mjs`: 169 tests, 169 pass, 0 fail, about 194 s, run after my last `collector.mjs` change. (Full log kept in the agent's scratch directory, not in the audit.)
- Smoke runs from the checkout:
  - `version` gives `released: false` with exit 0, and `--json` prints one object.
  - `--help` exits 0; an unknown command exits 2.
  - `status` with `KORDRUN_REQUIRE_OVERRIDES=1` refuses with `guard-default-location`, exit 1.
- Fixture-world smokes (a scratch script built on `tests/kordrun-fixtures.mjs`; temp folders, file-backed scheduler, guard on):
  - `init` installs a healthy collector; running `init` again reports unchanged with an identical snapshot.
  - `status`, `doctor`, `service status` and `project register`/`list` work.
  - Update to T2 gives `upgraded`, with scheduler calls disable, create, enable, run.
  - `rollback` gives `rolled-back` with the `no-retained-tarball` warning.
  - Update to T3 gives exit 5 `restored`: plugin restored, state unchanged, no `pending` left.
  - `remove` leaves no tasks and no state file.
- Crash recovery: I crashed a child process at each of `plugin-retired`, `plugin-published`, `collector-stopped`, `app-renamed`, `install-json-replaced` and `collector-started`.
  - After every crash, `status` warns `pending-recovery`, `service start` refuses `pending-recovery`, and `recover` takes over the stale lock.
  - The first four crash points end `recovered-restored` (healthy at T1); the last two end `recovered-finished` (healthy at T2).
  - No `app.old`, `app.new`, `app.failed` or `install.previous.json` is left behind, and a second `recover` reports `unchanged`.

## Fixes made during the smokes
- A failed update or rollback now prunes the failed candidate release from the store.
- The `use-rollback` message no longer says "older" when the CLI's release is simply a previous release of this home.
- `mentionsPath` now uses the host platform instead of a hard-coded `win32`.
- A `settle` helper keeps exit codes and result context when a command throws.
- `report` under the guard now refuses the default home.

## Interface deviations (additions only; no settled signature differs)
- `restoreInterruptedSwitch` returns an object (`{code, outcome, version, healthy, instance_id, started_at, reason, message}`), not a bare string.
- `installCollector` takes extra options and dependencies (`managed`, `requireService`, `expectedFiles`, `expectedVersion`, `stopWaitMs`, `sourceDir`, `env`, `checkpoint`). Its result adds `failure` (`switch-error` or `health-timeout`) and `message`.
- Extra exports from `collector.mjs`: `COLLECTOR_BASE_VERSION`, `SWITCH_MARKER`, `ensureCollectorRunning`.
- Extra recovery step names: `collector-removed` and `plugin-removed`, used for `remove`.
- The JSON result has an extra `details` field.
- `readState` throws `management-schema-unsupported` with component `compat`.
- `init` on a non-Windows platform without `--no-collector` refuses with `collector-unsupported-platform`, exit 7.
- `report` sets its environment keys on `process.env` while it runs, because the plugin-runtime `main` reads `process.env`.

All I1 signatures I consumed matched the settled interface.

## Open questions
- Is the `use-rollback` refusal intended when a newer CLI's release is in `previous`, for example re-applying T2 after rolling back to T1? R2 D4 says yes. The only way forward then is `rollback --to`, which may not be what users expect.
- A crash at `plugin-retired` leaves a `.kordrun-install-<uuid>` staging folder from I1's `replacePlugin` in the config home, and recovery does not delete it. Should recovery clean it up, or should `replacePlugin`?

## Limitations and what I did not verify
- I did not run the new `tests/*` suites written by the test writer (outside my verification scope), `npm run check` or `collector-lifecycle.test.mjs`.
- Not exercised:
  - `--tarball` retention and the printed `npm install -g` command
  - `check`/`verify` against a built tarball
  - `telemetry`, `report` and `init --telemetry`
  - real lock contention: my lock test was refused by `use-rollback` before it reached the lock, so the `kordrun-locked` refusal and its takeover via a `.takeover` claim file are untested.
  - crash recovery for `rollback`, `init` and `remove`: I only crashed during `update`.
  - restore failure (exit 6) through the CLI
  - any Linux or macOS run
- I ran nothing against real services, `~/.claude`, the real Kordrun or Dayflow folders, ports 4319/4320 or `DayflowTokenCollector`. Everything ran in temp folders with the guard on and an injected scheduler.
