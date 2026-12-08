<!-- Coordinator note: Final report from W-impl-collector for D035, as returned. -->

Plugin-only installations now check the audit store's layout, following decision 010 points 1–5. A T4 candidate is refused with `incompatible-audit-layout`, exit 1, nothing changed, in `check`, `init` and `update`. The compat and guard tests pass (22 of 22). All changes are in `tools/cli/lifecycle.mjs`; nothing is committed.

## Diff summary
- **New helper, `pluginStoreDir(ctx, state)`.** It decides which store's layout the compatibility check reads.
  - With a collector it returns the recorded collector data directory, so the collector path is unchanged.
  - Without one it reuses `machineDir`: `--data-dir` if the command accepts it (only `check` and `init` do), otherwise `resolveAuditDataDir`.
  - A resolution error becomes the existing `audit-store-unresolved` refusal (component `compat`).
  - No flags were added; `update` and `rollback` still reject `--data-dir`.

## Call sites changed
1. `recoveryPreflight` (line 488, the call site you labelled `update`): this is the pending-record preflight used by `init`, `update`, `rollback`, `remove` and `recover`. It now uses `pluginStoreDir`.
2. `initPreflight` (line 609): uses `plan.loc.dataDir` when there is a collector, otherwise `pluginStoreDir`.
3. `switchPreflight` (line 790): the normal preflight for both `update` and `rollback`; uses `pluginStoreDir`.
4. `check` with state (line 1308): uses `pluginStoreDir`, and a resolution error is added to the refusals list.
5. `check --no-collector` without state (line 1343): uses `pluginStoreDir` instead of `null`.
6. `doctor` (line 1426): uses `pluginStoreDir`; a resolution error is reported as a problem.

## Checks
- **`node --test --test-concurrency=1 tests/compat.test.mjs tests/kordrun-guard.test.mjs`:** 22 tests, 22 pass, 0 fail, 38 s.
- **Manual guarded check** with `KORDRUN_AUDIT_HOME` set to a store whose `layout.json` is layout 1:

  | Command | Result |
  | --- | --- |
  | `check t4.tgz --no-collector`, no state | exit 1, `incompatible-audit-layout` |
  | same, with `--data-dir` pointing at an empty folder | exit 0 (no `layout.json`, no refusal) |
  | `init --no-collector` with the base release | installed |
  | `check t4.tgz` on that plugin-only state | exit 1, `incompatible-audit-layout` |
  | T4 CLI `update` | exit 1, `incompatible-audit-layout`, snapshot unchanged |
  | `doctor` on the base release | exit 0 (compatible) |
  | `update` with both `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` set to different stores | exit 1, `audit-store-unresolved` (`ERR_KORDRUN_MACHINE_INVALID`) |
  | `remove` | removed |

- **Guarded resolution with nothing set** returns a null directory, so there is no layout refusal (point 3).

## Not settled or not verified
- I did not run `rollback` in the manual check, because it needs a retained previous release. It uses the same `switchPreflight` change as `update`.
- I did not see `doctor` actually report an incompatible layout. The active base release supports layout 1, so there was nothing to report.
- The `audit-store-unresolved` message keeps the existing `machineDir` wording, which shows only the first line of the error (here "Machine-local configuration is invalid:").
- I did not run the heavy CLI suites or `tests/kordrun-plugin-only.test.mjs`; those are for the test writer.
