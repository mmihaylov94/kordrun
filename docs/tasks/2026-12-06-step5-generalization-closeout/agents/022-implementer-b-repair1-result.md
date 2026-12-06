Actual result of D022 (W-impl-b repair round 1), as returned in the completion notification (harness
entities `&lt;`/`&gt;` restored to `<`/`>`). Usage reported: 31 tool uses, 480315 ms (this run).

---

M2, M3 and M4 are fixed and all scoped tests pass. One gap remains on M2: the new labels-only warning reaches the resolver's output, but `project-context.mjs` drops it before the user sees it. That needs a small change in A's file. I did not edit it. Nothing is committed or pushed.

## M2: two default collector directories no longer stop the runtime
- **Fix:** `tools/workflow/machine-local.mjs:213` (`machineDefaults`).
  - Two default audit stores still throw `ERR_KORDRUN_STORE_CONFLICT`, because the runtime reads that store.
  - Two default collector install directories now leave that default out instead of throwing. A warning that names labels only goes on a hidden `warnings` property of the returned object. The object's keys, and so what the loader receives, are unchanged.
- **Forwarding:** `machine-local.mjs:290` adds that warning to `resolveMachineLocal(...).warnings`.
- **Collector side unchanged:** its own `resolveMachineDir` still refuses with `ERR_KORDRUN_STORE_CONFLICT`.
- **Test:** ML-19 in `tests/machine-local.test.mjs:480` covers both sides. On the runtime side there is no throw, the collector default is left out, the loader result is ok, and the warning holds no path. On the collector side, `resolveMachineDir` still throws the conflict, and two audit stores still throw from `machineDefaults`.
- **Change for project-context.mjs:** `project-context.mjs:45-48` throws away `machine.warnings` on the success path. To show the M2 warning, `loadProject` should add `machine.warnings` to the loader result's `warnings`. No other change is needed there; it keeps calling `machineDefaults(...)` exactly as it does now.

## M3: one lexical same-path rule for the KORDRUN_*/DAYFLOW_* pair
- **Shared rule:** `machine-local.mjs:54` (`lexicalPathKey`) and `:63` (`samePath`).
  - Normalizes the path and strips trailing separators.
  - Ignores case on Windows.
  - Never touches the filesystem or resolves real paths.
- **Where it applies:** the pair check at `:241` now uses it. The real-path comparison stays only for the "file inside the repository" check and the split check, which are not the pair rule.
- **Deviation, a copy in the loader:** `config-loader.mjs:788` is a copy of the same rule, used at `:855`. The loader cannot import `machine-local.mjs`, because `config-contract.test.mjs:212` allows it only `config-*` imports, and that test is not mine. The brief allows a copy in that case, with a test proving the two agree.
- **Tests:**
  - ML-17 (`tests/machine-local.test.mjs:428`) runs the same inputs through `resolveMachineLocal` and `loadConfig` for all three variable pairs, and checks both give the same answer each time. The inputs cover:
    - an equal pair;
    - a trailing separator and a `.` segment;
    - a POSIX pair differing only in case (counted as different);
    - a Windows pair differing in case and separators (counted as the same);
    - a different pair on each platform.
  - ML-18 (`:463`) uses a junction or symlink to the same directory. Both copies, and the hook's resolver, now report `machine.env-conflict` consistently. Before, only one of them did.

## M4: collector refusals print no values from the environment or machine file
- **Hook side of the message:** `collector.mjs:594` (`hookResolution`) and `:604` (`hookMismatch`) now carry the source label. `mismatchText` at `:612` prints "the directory resolved from `<label>`" instead of the path.
- **Data-directory side of the message:** at `:674`, `install` echoes the data directory only when the caller passed it, meaning no source label or `flag:--data-dir`. Otherwise it prints "the data directory from `<label>`".
  - The CLI records that source at `:966`, exposes it as `ctx.dataSource` at `:981`, and passes it to `install` at `:1176`.
  - `dataDirSource` is a new optional option on `install`.
- **Status:** the status note uses the same text, and `status --json` gains `hook_data_dir_source` (`:799`).
- **Deviation:** the existing `hook_data_dir` field in `status --json` is kept, because an existing test asserts it and the brief says to change nothing else. It is a status field the user asks for, not a refusal or mismatch message.
- **RC-11 tightened** (`tests/rename-compat.test.mjs:248`):
  - In the mismatch case, the value from `KORDRUN_AUDIT_HOME` is now forbidden in the output. The message must name `env:KORDRUN_AUDIT_HOME`, and the data directory passed to `install` is still echoed.
  - A new case, where the data directory comes from `install.json`, forbids both values.
- **Collector tests:** in `tools/workflow/collector.test.mjs`, the install-refusal test and the status test now also check that the environment value is absent, that the source label is named, and that the flag value is echoed.

## Scoped test results
| Command | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `node --test tests/config-loader.test.mjs tests/machine-local.test.mjs tests/rename-compat.test.mjs` | 418 | 416 | 0 | 2 |
| `DAYFLOW_REQUIRE_OVERRIDES=1 node --test tools/workflow/collector.test.mjs` | 136 | 136 | 0 | 0 |

- I did not change `tests/config-loader.test.mjs` this round. Its existing equal-pair, Windows case and conflict tests pass against the loader's new copy of the rule, and ML-17 proves the two copies agree.
- The full suite was not run, as the brief asked.

Files changed this round, all under `c:/Users/mmiha/Programming/kordrun/`:
- `tools/workflow/machine-local.mjs`
- `tools/workflow/config-loader.mjs`
- `tools/workflow/collector.mjs`
- `tools/workflow/collector.test.mjs`
- `tests/machine-local.test.mjs`
- `tests/rename-compat.test.mjs`
