# F001 checks after repair rounds 1 and 2

Earlier evidence ([002-checks-f1.md](002-checks-f1.md)) stays as recorded for snapshot 4477a699….

## Snapshot a09a98d2… (repair round 1, decision F001-C1a)

Manifest [003-content-manifest-f2.json](003-content-manifest-f2.json). Sole runner W-tests (D039): progress suites exit 1, 46 tests, 45 pass, 1 fail — reviewer regression (b) through the CLI at `tests/progress-runtime.test.mjs:446` (`long-running` / `ci-long-running` where `waiting-ci` / `ci-pending` was expected for a new CI wait after a follow-up outcome); the same failure in the second F001 run (12 tests, 11 pass). Other suites passed (67/67, 116/116, 83 pass + 7 skipped). Source: [../agents/039-tests-run-f2-result.md](../agents/039-tests-run-f2-result.md). Disposition: [../review-dispositions-r2.md](../review-dispositions-r2.md).

## Snapshot bedcaa70… (repair round 2, decision F001-C1b) — final local snapshot of this round

Manifest [004-content-manifest-f3.json](004-content-manifest-f3.json). Sole runner W-tests (D041); fingerprint compare unchanged before and after.

| Command | Exit | tests | pass | fail | skipped |
| --- | --- | --- | --- | --- | --- |
| `node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs` | 0 | 46 | 46 | 0 | 0 |
| `node --test tests/config-v2.test.mjs tests/verification.test.mjs` | 0 | 67 | 67 | 0 | 0 |
| `node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs` | 0 | 116 | 116 | 0 | 0 |
| `node --test tests/plugin.test.mjs tests/plugin-install.test.mjs` | 0 | 90 | 83 | 0 | 7 (existing platform skips) |
| `node --test --test-name-pattern=F001-1 ...` (second run) | 0 | 12 | 12 | 0 | 0 |

Source: [../agents/041-tests-run-f3-result.md](../agents/041-tests-run-f3-result.md).

Not run locally: the whole `npm run check`. The required hosted Linux and Windows checks run it on the final PR head; their results are reported in the PR, not in this committed file.
