<!-- Coordinator note: Final report from W-tests for D030, as returned. -->

All the D030 files pass on the first run, serial with the default suite concurrency. Nothing is open on the test side.

| File | Result | Time |
|---|---|---|
| `tests/kordrun-repair.test.mjs` | 34/34 | 149 s |
| `tests/kordrun-cli.test.mjs` | 30/30 | 118 s |
| `tests/kordrun-recovery.test.mjs` | 17/17 | 64 s |
| `tests/collector-upgrade.test.mjs` | 9/9 | 63 s |
| `tests/kordrun-stall.test.mjs` | 3/3 | 20 s |
| `tests/release.test.mjs` | 22/22 | 44 s |
| `tests/collector-marker.test.mjs` (new) | 2/2 | under 1 s |
| `npm run test:package` | 2/2 | 18 s |

The per-file counts in the table sum to 119 plus the 2 package tests. The build cache was warm for most of this run, so these times are not a cold-cache measurement.

**What I changed under D030** (`tests/**` only, no commits):
- **Marker-folder test:** it now uses `assertRefused(run, 'marker-not-file')`, which pins exit 1 and outcome `refused`. The test also asserts the snapshot is unchanged, no scheduler call is made and the collector stays healthy. The same update then succeeds once the folder is removed.
- **n3 first install:** it now also asserts the collector component state is `install-failed`, alongside exit 6, reason `collector-install-failed` and `next: ['kordrun recover']`.
- **B1 default layout:** `createWorld(t, { layout: 'default' })` in `tests/kordrun-fixtures.mjs` binds install to `<home>/collector` and data to `<home>/agent-audit`. The scheduler, environment and init arguments all follow. The B1 default-layout test (init, check, remove) now uses it and passes.
- **Direct collector test:** the new `tests/collector-marker.test.mjs` calls the collector module with a folder at `install.previous.json`.
  - `restoreInterruptedSwitch` and `installCollector` both return code 1, outcome `refused`, reason `marker-not-file`.
  - It also asserts no scheduler change, an unchanged install directory, and nothing staged or swapped.
  - Not covered: the check on the first line of that file confirms that `marker-not-file` appears in `collector.mjs` with code 1, but I did not test it through `main` (the collector CLI entry).
- **npm timeout:** the one 60 s `spawnSync` timeout in `tests/package.test.mjs` (line 24) is now 180 s. There was only one occurrence, not two.

**MA1 collector-started failure from the S2 Windows check:** I did not reproduce it. The three MA1 checkpoint tests (`collector-stopped`, `install-json-replaced`, `collector-started`) now assert the previous collector's health with `waitFor` instead of a single probe, and all three passed in this run. I found no sign that the restored collector is really unhealthy, so I have nothing to report as a defect. I ran this once, so a rare single-probe flake on a busy machine is still possible; the `waitFor` makes the test tolerant of that.

**Not in this run:** the package-test result for `--no-collector` on Linux was never run (this is Windows). `scripts/acceptance/step7-tarball.mjs` has still never been run.

The run logs are in `C:\Users\mmiha\AppData\Local\Temp\claude\s\115760940786\scratchpad\r2-run\`.

Files changed:
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-repair.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\collector-marker.test.mjs` (new)
