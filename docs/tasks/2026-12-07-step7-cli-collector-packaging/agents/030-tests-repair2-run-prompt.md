# D030: W-tests (resume), repair round 2, run and settle

The S2 Windows check is finished (evidence/007-check-s2.md). I2 finished D026 (agents/026-impl-collector-repair2-result.md)
and is finishing D029: `marker-not-file` becomes exit 1, refused before any change, in update, rollback, init,
recover and check. You are cleared to run once D029 lands. Check that `marker-not-file` appears in tools/workflow/collector.mjs
with code 1 before you run the marker test.

## Steps

1. **Align your D027 tests with D026 and D029.**
   - The marker-folder test expects reason `marker-not-file` with exit 1.
   - The n3 first install expects component state `install-failed`, reason `collector-install-failed`, exit 6 and
     `next: kordrun recover`.
   - B1: a custom install path needs a world whose scheduler is bound to that path. I2 saw `init` exit 4 because the
     file scheduler starts collectors for `world.installDir`. Support a custom install directory in `createWorld`, or
     set `world.installDir` to `H\collector`.
2. **Decision 007 addendum.**
   - Raise the 60 s npm `spawnSync` timeouts in tests/package.test.mjs lines 14 and 24 to 180 s.
   - Investigate the MA1 collector-started failure: "a collector is running" was null after the restore. Use
     `waitFor`, not a single probe. If the restored collector is really unhealthy, report it with evidence and do not
     work around it.
3. **Run serially**, with the default suite concurrency: kordrun-repair, kordrun-cli, kordrun-recovery,
   collector-upgrade, kordrun-stall and release, then `npm run test:package`. Report counts and times.

## Rules

Edit only tests/**. Do not commit. Never kill processes by image name. You are the sole runner after D029. Keep your
turns few.
