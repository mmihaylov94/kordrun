# F002 evidence: publication race reproduction, fix and tests

- **User reproduction** ([prompt](../prompt.md)): the original process was paused between `writeState(null)` and the
  exclusive evidence write; a second process with the same task and snapshot returned `resumed` and wrote the
  evidence; the original then exited with `EEXIST`. The command passed and ran once.
- **Failing first** ([048 result](../agents/048-impl-b-publish-result.md)): the new two-process regression, with the
  publish hold wired and the fix not applied, failed `B must be refused while A publishes` (B exit 0 `resumed`,
  A exit 1 `EEXIST`). This is the user's reproduction, made deterministic.
- **Fix:** the owner keeps `active.phase = "publishing"` with its PID through publication and writes the evidence and
  clears the claim under the admission lock; the after-run manifest and all commands stay outside the lock. Repair
  round 1 polls a transiently busy Windows lock file at publication; repair round 2 bounds that poll (Windows only,
  60 s) and rethrows with the claim recoverable by a retry.
- **Focused run on the final snapshot** (`f0dd8c45…`, identical before and after the run):
  `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs`, exit 0, 37 tests, 33 pass, 0 fail, 4 skipped
  (two symlink tests: EPERM creating links here; R3 SIGTERM: POSIX only; criterion 24: Git Bash always present here).
  Output: [002-focused-run.txt](002-focused-run.txt), fingerprints: [002-focused-fingerprint.txt](002-focused-fingerprint.txt).
  It includes the F002 race regression, the dead-owner-while-publishing recovery, the EPERM cases, the F001 admission
  race and lock-recovery tests, interrupted-run recovery (criterion 18) and repair R1.
- An earlier focused run ([001-focused-run.txt](001-focused-run.txt): 34 tests, 30 pass, 0 fail, 4 skipped) started on
  snapshot `4e6ca086…`, and repair round 1 edited files while it ran, so it is not counted for any snapshot. A second run
  was stopped when repair round 2 began and its output was discarded.
