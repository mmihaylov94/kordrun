<!-- Coordinator note: W-tests (runtime a52b689e5a54f7158) full report for D022, extracted from the subagent transcript. The recorded result file agents/022-tests-repair1-finish-result.md captured only the agent's later closing note (the extractor matched the last message); this is the full report it refers to. -->

Repair round 1 is finished on the test side. Every listed file passed, in both the cold and the warm run.

## Final tables
All runs were serial per file (`node --test --test-concurrency=1`), with the default suite concurrency of 2. I was the only runner. For the cold run I deleted only my own build-cache directory first.

| File | Cold cache | Warm cache |
|---|---|---|
| `tests/kordrun-repair.test.mjs` | 31/31, 140 s | 31/31, 124 s |
| `tests/kordrun-cli.test.mjs` | 30/30, 110 s | 30/30, 86 s |
| `tests/kordrun-recovery.test.mjs` | 17/17, 89 s | 17/17, 73 s |
| `tests/collector-upgrade.test.mjs` | 9/9, 78 s | 9/9, 60 s |
| `tests/release.test.mjs` | 22/22, 54 s | 22/22, 40 s |

| File (run once) | Result |
|---|---|
| `tests/kordrun-guard.test.mjs` | 12/12, 36 s |
| `tests/tar-reader.test.mjs` | 14/14, 8 s |
| `tests/compat.test.mjs` | 10/10, 1 s |
| `tests/kordrun-stall.test.mjs` (new) | 3/3, 24 s |
| `tests/package.test.mjs` (via `npm run test:package`) | 2/2, 22 s |

MA5: cli, recovery and upgrade took 277 s cold and 219 s warm, for 56 tests. That compares with 519.6 s before the cache and about 306 s in I2's run. `cache.log` for the cold run shows 6 misses (the variants base, t2, t3, t1b, t4 and crlf) and 27 hits.

`tests/config-runtime.test.mjs` and `tests/historical-resume.test.mjs` were not rerun this round. Their last runs were 102/102 and 4/4. `tests/package.test.mjs` needed `npm run test:package` because the test requires `npm_execpath`.

## What changed in `tests/`
- **Diagnostics removed** from `kordrun-fixtures.mjs`: `diagnose`, `probeWhy`, and both temporary log writers. I also deleted the leftover `kordrun-s7-diag.log`. The live-supervisor guard stays: the stub vouches for and kills only supervisors of its own world that are still running, and skips any other PID silently.
- **Builds kept off the event loop.**
  - `suiteOf(name, { prebuild })` builds and extracts every variant a file uses before any test starts. It is set in `kordrun-cli`, `kordrun-recovery`, `collector-upgrade` and `kordrun-repair`.
  - A new guard in `buildFresh` and in the cache-lock wait fails loudly if a synchronous build or `Atomics.wait` happens while an in-process `runCli` is in flight. A missed `prebuild` entry is now an explicit error instead of a flaky test.
  - `killAll` now uses an async `taskkill`.
- **Cache made robust:**
  - Each process copies the entry it uses into its own workspace, so nothing a test touches points into the shared cache any more.
  - The reader retries if an entry vanishes mid-read and drops an entry that stays unreadable.
  - Publishing is best effort and the builder uses its own build, so a vanished cache costs only a rebuild.
  - The cache directory is recreated on demand.
  - The shared extracted `package/` is gone, so each process extracts its own copy.
- **New `tests/kordrun-stall.test.mjs`**, run alone because it blocks the process.
  - **Stall regression:** a T1 to T2 update with `--wait-seconds 5`. The first probe after the scheduler run is in flight while the process blocks for 7 s. It expects `upgraded`, exit 0, the new instance running and matching the reported `instance_id`, no marker, exactly one `stop requested` (the old instance), and no taskkill calls.
  - **Status retry:** a single missed probe leaves the collector healthy and not `stopped`. A second test confirms that when every probe misses, `status` still reports `stopped` with exit 4.
- Earlier this round, also in `tests/`: five MA1 switch-window tests in `kordrun-repair.test.mjs`, and fixes to the m2, m4, release identity and package tests.

I did not run the stall test against the old product code. It passes against I2's fix, and I2's reproduction showed the old behavior.

## Cache wipe cause
I found it, and it was mine. The cache directory is created at 22:31 local (20:31Z), which is the start of my killed `three.sh` run, whose first command was `rm -rf` on the shared cache. I2's pattern run (PID 7908) had started at 22:28:57 local, so I deleted the cache under a running test process. That gave the `release-manifest-missing` and "tarball does not exist" failures. The first miss in `cache.log` at 20:43Z is simply I2's next run rebuilding. The per-process snapshot above is the fix.

## Open
- `tests/kordrun-stall.test.mjs` is not in the `npm test` script in `package.json`, which I may not edit. The coordinator needs to add it.
- The marker-write MA1 test accepts exit 5 or exit 6. With a folder in the marker's place it ends in exit 6 with the pending record kept, because the restore finishes healthy and then `rmSync` fails on the folder.
- `scripts/acceptance/step7-tarball.mjs` has still never been run, which I wasn't allowed to do.

## Files changed
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-stall.test.mjs` (new)
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-repair.test.mjs` (new, from D018)
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-cli.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-recovery.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\collector-upgrade.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\release.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\config-runtime.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\scripts\acceptance\step7-tarball.mjs`

The run logs are in `C:\Users\mmiha\AppData\Local\Temp\claude\s\115760940786\scratchpad\fin-cold`, `fin-warm` and `fin-once`.
