# Decision 007: S2 review and check dispositions, repair round 2 (coordinator)

These are coordinator decisions on S2, commit 52559bf. Repair round 2 is the last of the 2 allowed. Inputs:
- The review, agents/025-reviewer-s2-resume-result.md (W-reviewer, D024 partial, then D025).
- The WSL `npm run check` on S2, run in a WSL-filesystem clone with Node 22.23.5. It took 461 s: 1497 tests, 1456 passed, 1 failed,
  40 skipped. The failure: tests/package.test.mjs:186. `check` on Linux without `--no-collector` correctly exits 7
  (collector-unsupported-platform), but the test does not pass the flag. Log (local only): scratch `check-wsl-s2.txt`.
- The Windows `npm run check` on S2 is still running. Any failure there is added to this round.

| Finding | Disposition | Owner | Required change |
| --- | --- | --- | --- |
| B1 overlap guard refuses the default Windows layout | Accepted | I2, test writer, docs | For the home: refuse an install directory that equals or contains the home. An install directory inside the home is allowed unless it equals or contains the home's own entries (`installation.json`, `kordrun.lock`, `releases/`). The data and Claude directories keep the check in both directions. Tests: kordrun-repair.test.mjs:238 expects acceptance; add a default-shape case (home H, install `H\collector`, data `H\agent-audit`) for init, check and remove; keep the refusals for equal, containing and entry-overlap cases. Docs: USER_WORKFLOWS and AGENT_AUDIT wording, and the MA2 row note here. |
| n1 a cleanup failure after a healthy restore is reported as a failed restore | Accepted | I2, test writer | In `restoreFromMarker`, step 9 (remove `app.failed` and the marker) only warns. A marker path that is not a regular file is refused before any change, with a manual next step. Tests: the MA1 checkpoint and marker-folder tests pin exit 5 and assert that recovery finishes. |
| n2 a recovery can leave the collector running with its task disabled | Accepted | I2, test writer | `ensureCollectorRunning` enables its own task when it exists and is disabled, even when the collector already answers. Add a test. |
| n3 first-install throw labelled restore-failed | Accepted | I2 | Use `collector-install-failed` on the first-install throw in `initForward`, as decision 005 m2 requires. Keep the exit codes. |
| n4 `check` does not detect a swapped prebuilt plugin | Accepted (docs) | Docs | Document that `check` binds the plugin sources through `release_hash`, and that `update` and `init` rebuild the plugin and refuse a mismatch before any managed change. |
| n5 orphaned JSDoc | Accepted | I2 | Move `pathWithin` so `insideRealDefault` keeps its comment. |
| n6 `service start` health check is a single probe | No change | none | `service start` calls `waitHealthy(config, probe, deps.waitMs ?? 20000, ...)` (collector.mjs, `service` start branch), which includes the D021 final probe. |
| Linux check exit 7 in tests/package.test.mjs:186 | Accepted | Test writer | Pass `--no-collector` on non-Windows platforms. On Linux also assert that `check` without it exits 7 with `collector-unsupported-platform`. |
| Test quality (exit 5 or 6, exit 4 or 6) | Accepted | Test writer | After n1, pin each fault test to its expected exit. |
| D1 docs follow B1 | Accepted | Docs | As in B1. |
| D2 Linux exit 7 list omits `check` | Accepted | Docs | Add `check` without `--no-collector`. |
| D3 first-install `npm install -g --offline` without `--ignore-scripts` | Accepted | Docs | Add `--ignore-scripts` to every documented `npm install -g` of the tarball. The package has no lifecycle scripts, but a tampered tarball's would run before `verify`. |
| D4 README names `kordrun-0.1.0-dev.0.tgz` | Accepted | Docs | Use the current naming, or a placeholder that cannot go stale. |
| D5 AGENT_AUDIT exit wording | Accepted | Docs | Name exit 5 (restored), 6 (restore failed, `kordrun recover`) and init's exit 4. |
| D6 restore wait wording | Accepted | Docs | "Restores wait up to 30 seconds." |
| MA5 CI duration | Open | Coordinator | Measured from the hosted PR runs. |
| m3 redaction not re-verified, plus the other "not reviewed" items | Open | W-reviewer | Targeted check in the final affected review. |

Addendum (after D028): the command that `rollback` and a restored `update` print (`cliInstallCommand`, lifecycle.mjs) has no
`--ignore-scripts`. Accepted as part of D3: I2 adds it in code, W-tests updates any assertion on the exact command, and the
docs note telling readers to add it themselves is removed once the code prints it.

Addendum (Windows S2 check, evidence/007-check-s2.md): two failures are added to this round, both owned by the test writer.
- The MA1 collector-started test found no running collector after the restore. Rerun it on the round 2 tree with the n1 pin.
  If it still fails, find out whether the restored collector is unhealthy (a product defect, to report) or whether the test's
  check is a single probe (use `waitFor`).
- The step 6 package test's npm `spawnSync` timeout of 60 s expired under load. Raise it to 180 s. That is not a weaker
  assertion, only more time for the same work.

Addendum (after D030, coordinator): the round 2 tests passed (agents/030-tests-repair2-run-result.md). The MA1
collector-started failure did not reproduce; the three MA1 checkpoint tests now wait for the previous collector's health
with `waitFor`, and no restored collector was found unhealthy. The coordinator made three small edits outside any agent's
ownership: it removed the USER_WORKFLOWS.md note telling readers to add `--ignore-scripts` (the printed command now has it),
added the new `tests/collector-marker.test.mjs` to `npm test` in package.json, and listed it in roadmap checklist row 7.
