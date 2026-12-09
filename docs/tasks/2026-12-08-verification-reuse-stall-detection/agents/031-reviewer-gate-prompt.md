# D031 — resume W-reviewer: gate decision with the actual S3 result

Actual S3 result (`evidence/007-checks-s3.md`, `agents/029-check-runner-s3-result.md`), fingerprint unchanged before
and after: `npm run check` exit 1 — validate exit 0; 1905 tests, 1856 pass, 1 fail, 48 skipped, 1318 s. The failure is
AC-13 "an update that dies after app-renamed is restored by kordrun recover" (`tests/kordrun-recovery.test.mjs:101`,
`kordrun status` exit 4, collector stopped, warning `cli-differs-from-active`). `tests/kordrun-recovery.test.mjs`
alone on the same snapshot: 17/17 pass (83 s). It failed in all three full runs (S1 app-renamed, S2 collector-started,
S3 app-renamed) and passed every standalone run. This diff does not touch `tests/kordrun-recovery.test.mjs` or the
kordrun CLI/collector code (check with the changed-path list). All new tests passed, including the AC17 Dayflow-shaped
comparison (7 subtests) and the 26 progress-classifier tests.

Decide the review gate: closed (with the local check reported as not clean and C13 as a stated limitation, hosted
required checks deciding) or not closed, with the reason. Use at most 5 tool calls; no new review of unchanged code.
