# D012 test writer resume: close gaps, then one sequential run (W-tests)

I2 is done (agents/010-impl-collector-fix-result.md). Product code is now stable for this round; only you write.

1. **Staging location.** Plugin staging folders and retired copies live in the config home itself (I1
   `stageArtifact`), not under `skills/`. Fix `stagingFolders`/`retiredCopies` in `tests/kordrun-recovery.test.mjs`
   and the leftover test in `tests/kordrun-cli.test.mjs` so they look in the config home, and assert that a real
   crash at `plugin-retired` leaves a folder that is then reported (not vacuously passing).
2. **Recovery-first coverage** (I2's listed gap): `init`, `rollback` and `remove` with a pending record recover
   first and stop with `recovered-*` (exit 1, `next` names the rerun); and the reduced preflight still refuses a
   guard violation (for example an explicit `--config-home` inside a real default) while a record is pending.
   Use the existing crash-child pattern; keep the added runtime small.
3. Then run once, sequentially (`--test-concurrency=1`): `node --test --test-concurrency=1
   tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs` and report counts,
   duration and any failure verbatim. If a failure is a product defect, report it; do not weaken assertions.

Rules as before: no machine-wide kills, no real services or defaults, do not run the acceptance script. End with
a report before the turn limit.
