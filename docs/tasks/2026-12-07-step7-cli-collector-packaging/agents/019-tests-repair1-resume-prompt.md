# D019: W-tests (resume of D018), repair round 1, finish and run

You stopped at your turn limit. Your last line was "The same escape trap again. Fix with Edit." All modified files pass
`node --check` now. If an edit you meant to make did not land, redo it.

I1 (D016) and I2 (D017) are finished, and the product code is now stable. You are the sole test runner on this machine:
no other agent runs tests while you work. Read their results:
- docs/tasks/2026-12-07-step7-cli-collector-packaging/agents/016-impl-release-repair1-result.md
- docs/tasks/2026-12-07-step7-cli-collector-packaging/agents/017-impl-collector-repair1-result.md

The second one has a "For W-tests" list with the exact reason codes, exit codes, `restoreWaitMs` and `check-partial`.

## Remaining work, in order

1. **release.test.mjs:116-120.** Hash with the identity entry:
   `computeSourceMap(..., { baseVersion, identity: release.releaseIdentity(manifest) })`.
   This is I1's note.
2. **MA1 switch-window fault tests.** Your kordrun-repair suite covers only the init path. Add tests for a failed marker
   write, EBUSY on `app.old` after the stop, and a throw during the switch. Each must end in either exit 5 with the
   previous collector healthy, or exit 6 with the pending record kept. Use injected deps; keep them few and fast.
3. **Run every touched or new test file serially** (`--test-concurrency=1`) on the stable tree:
   - tests/kordrun-repair.test.mjs
   - tests/kordrun-cli.test.mjs
   - tests/kordrun-recovery.test.mjs
   - tests/collector-upgrade.test.mjs
   - tests/release.test.mjs
   - tests/tar-reader.test.mjs
   - tests/compat.test.mjs
   - tests/config-runtime.test.mjs
   - tests/historical-resume.test.mjs
   - tests/kordrun-guard.test.mjs
   - tests/package.test.mjs

   Fix a failure only when the test's expectation of an exact reason code or message is wrong. Never weaken a
   behavioral assertion. If you find a product defect, report it with evidence and do not work around it.
4. **MA5.** Report per-file wall times for the step 7 heavy files, using the shared build cache. Compare them with
   these earlier times: cli/recovery/upgrade 519.6 s for 56 tests, and the I2 run at 470 s. Also give the time of a
   cold cache versus a warm cache, if you can measure it cheaply.

## Rules

You must keep these rules:
- **Ownership:** edit only tests/** and scripts/acceptance/step7-tarball.mjs. Do not commit.
- **Isolation:** use only isolated homes, `DayflowTest-*` task names and non-default ports.
- **Processes:** never kill processes by image name. Kill only PIDs you started.
- **Not allowed:** do not run `npm run check`.
- **Turn budget:** save turns. Do not reread whole large files; use Grep and targeted reads.

Return:
- Files changed.
- Tests added since D018, mapped to findings.
- Exact commands, with pass/fail counts per file and wall times.
- Product defects found, if any.
- Anything you did not finish.
