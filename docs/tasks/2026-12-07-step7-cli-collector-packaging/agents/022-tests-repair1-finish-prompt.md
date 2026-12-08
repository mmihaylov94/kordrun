# D022: W-tests (resume), finish repair round 1

I2 found and fixed the root cause; read agents/021-impl-collector-stop-race-result.md. In short:
- A synchronous release build in the test process stalled the event loop.
- `waitHealthy` then gave up without a last probe, so the product's restore path stopped the healthy new collector.
- `waitHealthy` now makes a final probe, and `status` retries once, so the product side is fixed.

Your evidence/005 hypothesis was right.

## Your work (tests/** only), in order, few turns

1. **Remove the temporary diagnostics** from tests/kordrun-fixtures.mjs: `diagnose`, `probeWhy`, the
   `kordrun-s7-diag.log` and `kordrun-s7-skipped-kills.log` writers. Keep the D020 live-supervisor guard. It now skips
   silently, or records into the world's own calls file if a test uses that.
2. **Keep builds off the event loop of in-process CLI tests.** Keep `prebuild`, or build in a child process, whichever is
   simpler and robust. No synchronous build or `Atomics.wait` may run while a world's CLI operation is in flight.
3. **Build cache robustness.** I2 saw `%TEMP%\kordrun-s7-build-cache` wiped and rebuilt mid-run at 20:43Z, giving
   `release-manifest-missing` and "tarball does not exist". Your killed runs or their cleanup may have been the cause:
   check that. Make the cache read survive a concurrent prune or rebuild: a version-keyed directory, atomic rename, and
   no deletion of an entry another process may be using.
4. **Regression test for the stall** (I2's suggestion). During the in-flight probe after the task run, block the
   process for longer than `--wait-seconds`. Expect `upgraded`, exit 0, the new instance still running, and only the
   planned stop of the old instance. Use I2's reproduction: a T1 to T2 update, `--wait-seconds 5`, a 7 s synchronous
   stall. Also cover the `status` retry: a single missed probe does not report `stopped`.
5. **Final runs**, serial per file, with the default suite concurrency. You are the sole test runner:
   - kordrun-repair, kordrun-cli, kordrun-recovery, collector-upgrade and release: first with a cold cache (delete
     only your own cache directory first), then with a warm one.
   - kordrun-guard, tar-reader, compat and package once.

   Report counts and wall time per file.

## Rules

- Do not commit.
- Use only isolated homes, `DayflowTest-*` task names and non-default ports.
- Never kill processes by image name.
- Delete only temp folders your own tests created (`kordrun-s7-world-*` leftovers from your killed runs may be removed).
- Do not run `npm run check`.

Return:
- Files changed.
- The cache wipe cause, if found.
- The tests added.
- The tables of runs.
- Anything open.
