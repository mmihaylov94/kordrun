<!-- Coordinator note: Report from W-tests for D036 (tests written, not run; runs after D035 joins), as returned. -->

I wrote the round 3 tests and fixed the portable `report` check. I have not run anything, as instructed. `node --check` passes on both files.

**`tests/kordrun-plugin-only.test.mjs` (new).** It follows decision 010. It uses the base and T4 releases (T4 supports layout 2 only) and an isolated world per test. The two per-platform tests run with a platform value of `win32` and of `linux`.
- **`check` before `init`:** `check <T4> --no-collector --data-dir`, per platform.
  - With no store it exits 0 with outcome `checked`.
  - With a layout 1 `layout.json` it is refused as `incompatible-audit-layout` (component `compat`, exit 1). The snapshot is unchanged, no home is created and there are no scheduler calls.
  - The same store accepts the base tarball.
- **Plugin-only installation (`init --no-collector`), per platform:**
  - The store comes from `KORDRUN_AUDIT_HOME`, with no `--data-dir` and no `--no-collector`.
  - `check <T4>` and `update` with the T4 CLI are both refused with `incompatible-audit-layout`, and the snapshot and `installation.json` are unchanged.
  - With no store, the same update succeeds.
- **`doctor` and `rollback`:** the fixtures can set both up.
  - I `init` plugin-only with base, then `update` with the T4 CLI while there is no store, so base is retained.
  - A layout 1 store then makes `doctor` report `incompatible-audit-layout` (in refusals or warnings) and change nothing. I could not pin its exit code or whether it is a refusal or a warning, because decision 010 does not say.
  - A layout 2 store makes `rollback` to base refused with `incompatible-audit-layout`, with nothing changed.
- **Resolution error:** an invalid explicit machine file (`KORDRUN_MACHINE_FILE`, no `KORDRUN_AUDIT_HOME`) gives `audit-store-unresolved` (component `compat`, exit 1). It does so for `check --no-collector` and for `update` of a plugin-only install, and changes nothing. This is the one guess I'm least sure of, because I assumed an invalid machine file raises a resolution error under the guard. If it doesn't, I'll adjust on the first run.
- **Collector path unchanged:** a real collector install creates a layout 1 store. `check <T4> --data-dir` and `update` with the T4 CLI are both refused, nothing changes, and the collector keeps running.

**Acceptance script (`scripts/acceptance/step7-tarball.mjs`).** The portable `report` check no longer passes `--data-dir`; the environment already sets `KORDRUN_AUDIT_HOME`. I checked every other portable `kordrun` call against `ACCEPTS` in `tools/cli/main.mjs` and found no other flag it rejects. `project` accepts `--data-dir`, and `init` accepts the full set in `initArgs`.

When you tell me D035 has joined, I'll run only `tests/kordrun-plugin-only.test.mjs` and `tests/kordrun-guard.test.mjs`. I made no commits.

Files are in `c:\Users\mmiha\Programming\kordrun`:
- `tests/kordrun-plugin-only.test.mjs`
- `scripts/acceptance/step7-tarball.mjs`
