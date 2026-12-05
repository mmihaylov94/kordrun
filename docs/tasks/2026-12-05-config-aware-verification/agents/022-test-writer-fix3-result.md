<!-- Coordinator note: actual final report of D022 (runtime af5bd8e22fce47edd), copied from the
task notification; no change. -->

The runtime reduction and the r-2 and r-3 tests are done. Every one of my files passes, with 12 shell probes skipped (no pwsh or Linux bash locally). I did not run `npm run check` or `tests/plugin.test.mjs`.

**Timings.** These are single-file runs on a machine that other agents were also loading, so the numbers are noisy.

| Test | Before | After |
|---|---|---|
| AT-07 configured flow (`verification.test.mjs`) | 460 s in your full check; 88 s on a quiet machine, 146 s under load | 54 s alone |
| AT-10 bootstrap table (`ci-readiness.test.mjs`) | 318 s in the full check; 65 to 111 s alone | 40 s |
| AT-10 configured table | 217 s in the full check; 50 to 81 s alone | 21 s |
| `ci-readiness.test.mjs` as a whole | about 200 s together with delivery | 85 s |
| `delivery-context.test.mjs` as a whole | 176 s | 83 s |

The "before" figures from your full check ran with every file in parallel, so they are not comparable with my single-file numbers.

**Final scoped runs, each file run once**

| File | Result | Duration |
|---|---|---|
| `tests/verification.test.mjs` | 38 of 38 pass | 54 s alone, 56 s together with the next two files |
| `tests/command-render.test.mjs` | pass | with the combined run |
| `tests/shell-probe.test.mjs` | pass, 12 skipped | with the combined run |
| `tests/ci-readiness.test.mjs` | 61 of 61 pass | 85 s |
| `tests/delivery-context.test.mjs` | 21 of 21 pass | 83 s |

The combined run of `verification.test.mjs`, `command-render.test.mjs` and `shell-probe.test.mjs` totals 89 tests, 77 passing, 0 failing, 12 skipped, in 56 s. That is all I measured for command-render and shell-probe. The verification run was taken before I added r-2, r-3 and the CLI step, so its count of 38 excludes them. I only checked that they pass in the combined run.

**How the time was cut (K-7)**
- **In-process consumers:** a new `consumerIn` in `tests/verification-fixtures.mjs` calls the same `verifyMain`, `deliveryContextMain` and `ciReadinessMain` the CLI uses, with the same dependency object. It skips the node start-up per call and keeps the task configuration cached until the repository changes.
- **Cache safety:** the cache is cleared by any record, start, commit, config-write or non-read-only git call made through the project helper.
- **Converted tests:** `select`, `context`, `check`, `checkMany`, `selectBuildCheck`, the ci-readiness `evaluate` and the delivery `deliver` are now in-process and async. The old CLI versions remain as `selectCli`, `contextCli`, `checkCli` and `selectBuildCheckCli`. Call sites got `await`.
- **Shared repository:** seven configured delivery cases now share one repository, and each case sets the remote it needs.
- **Assertions:** no assertion was removed or weakened, and every case ID is still in a test title.

**CLI end-to-end coverage kept**
- **`verify`:** a new step runs context and select with exit 0, check with exit 0, stale exit 1, invalid evidence exit 2, and a missing task exit 3 (`task-invalid`).
- **`ci-readiness`:** a new step runs exit 0, 1, 2 and 3 (`head-unavailable`). The existing usage cases still spawn it.
- **`delivery-context`:** the usage-error cases and the installed-artifact cases (AC14) still spawn it. The artifact only ever runs as a CLI.

**New tests**
- **r-2:** in the M-1 step of `tests/verification.test.mjs`, reuse from evidence recorded for this platform is current. Reuse from the other platform's evidence fails with exit 2 and `evidence.reuse-mismatch` at `/reuse/platform`.
- **r-3:** in the m-2 step, `file://` URLs built from the actual home, temp and repository directories are reported. So are fake-root forms such as `file:///tmp/x` and `file:///home/someone/...`. `src/tmp/x`, `file:///src/tmp/x`, `file:///tmpl/x` and `file:///rootfs/x` are not reported.
- **Implementation check:** both pass, so implementer A's change is in. A literal `grep "reuse/platform"` of `verification.mjs` finds nothing, because the pointer is built as `'/reuse/' + field`.

**Earlier concern, now closed:** the AC11 failure from the previous round (ci-readiness treating a `review-only` verdict as unverified) no longer fails. It passes in this run, so the implementers have fixed it since.

**Still outstanding**
- Hosted Windows wall time is not measured. The remaining cost is mostly project setup, at about 8 to 10 s per project.
- Parallelism under `npm run check` will still inflate the per-file times.

Files are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `verification-fixtures.mjs`
- `verification.test.mjs`
- `ci-readiness.test.mjs`
- `delivery-context.test.mjs`
