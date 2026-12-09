# F001 checks

## Reproduction (unchanged code, HEAD 5fe4fb1)

`node --test --test-name-pattern="F001-1" tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs`: exit 1, 6 tests, 0 pass, 6 fail. The CLI `--now` test failed at the 1-minute point of a CI wait opened after the outcome with `{"state":"idle","open_wait":null}` (expected `waiting-ci` / `ci-pending`); `--record` appended `idle` where `waiting-ci` was expected. This matches the user's report on 5fe4fb1. Source: [../agents/032-tests-regression-result.md](../agents/032-tests-regression-result.md).

## Fix snapshot

Fingerprint 4477a699477d0a92bef84c3bbcb716245f03668aca263803f5d89d42a23dc462 ([001-content-manifest-f1.json](001-content-manifest-f1.json)); production change limited to `tools/workflow/progress.mjs` (`taskProgressContext`, doc comment, `no-pending-work` text).

## Focused checks (sole runner W-tests, D034)

| Command | Exit | tests | pass | fail | skipped |
| --- | --- | --- | --- | --- | --- |
| `node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs` | 0 | 40 | 40 | 0 | 0 |
| `node --test tests/config-v2.test.mjs tests/verification.test.mjs` | 0 | 67 | 67 | 0 | 0 |
| `node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs` | 0 | 116 | 116 | 0 | 0 |
| `node --test tests/plugin.test.mjs tests/plugin-install.test.mjs` | 0 | 90 | 83 | 0 | 7 (existing platform skips) |
| `node --test --test-name-pattern=F001-1 ...` (second run) | 0 | 6 | 6 | 0 | 0 |

Source: [../agents/034-tests-focused-run-result.md](../agents/034-tests-focused-run-result.md). The fingerprint compare was unchanged before and after the runs.

Not run locally: the whole `npm run check` (one-function change; FOLLOW_UP runs affected checks per stable snapshot). The required hosted Linux and Windows checks run the whole suite on the final PR head and are reported in the PR, not in this committed file.
