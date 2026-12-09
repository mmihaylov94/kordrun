# F001 evidence 001: hosted CI baseline timings (head 16fdc9a, run 48299003164)

Source: `gh api --allow-escape-sequences repos/mmihaylov94/kordrun/actions/jobs/<id>/logs` for job 148285947809 (Windows, 18m06s) and 148285947129 (Linux, 4m46s). Per-file sums are the sum of top-level test `duration_ms` values in the TAP log, attributed to a test file by matching the test title against the test sources (titles built at run time stay unmatched and are counted separately). `node --test` runs files in parallel (3 at a time on the 4-vCPU runners), so the sums exceed wall time.

Windows step times: checkout 8 s, setup-node 5 s, `npm run check` 12:11:42 to 12:29:22 (17 min 40 s; reported duration_ms 1058299.6), plugin build/verify and release pack together about 7 s (12:29:22.6 to 12:29:29.8). Job 12:11:27 to 12:29:30. Linux: `npm run check` 12:11:30.6 to 12:16:05.8 (4 min 35 s; duration_ms 274518.9). 1987 tests: 1955 pass, 32 skipped, 0 fail.

## Windows per-file sums (seconds, tests, longest test)

```
tests 1571 sum_s 2958 unmatched 272 37s
   376.8   63    40.3 tests/config-runtime.test.mjs
   318.9   31    27.1 tests/override-runtime.test.mjs
   278.1   18    51.8 tests/profile-record.test.mjs
   210.5   23    20.9 tests/verify-run.test.mjs
   149.5   22    29.6 tests/dispatch-profile.test.mjs
   141.8   11    39.6 tests/ci-readiness.test.mjs
   128.8    2   114.6 tests/bookkeeping-replay.test.mjs
   126.5   33     7.1 tests/profile-report.test.mjs
   110.5   14    24.6 tests/ci-wait.test.mjs
   108.5  135    30.4 tools/workflow/collector.test.mjs
    98.1   64    91.8 tests/verification-route.test.mjs
    59.4   13    22.0 tests/delivery-context.test.mjs
    57.9    5    57.8 tests/kordrun-permissions.test.mjs
    57.2   13     6.5 tests/progress-runtime.test.mjs
    56.8    1    56.8 tests/kordrun-cli.test.mjs
    56.0    7    49.3 tests/verification.test.mjs
    54.0   53     2.2 tools/workflow/workflow.test.mjs
    51.7   16    13.2 tests/legacy-cli.test.mjs
    48.8   12     9.6 tests/route-record.test.mjs
    44.7    8     8.0 tests/batch-record.test.mjs
    34.5    2    34.5 tests/verification-dayflow-shape.test.mjs
    32.2    1    32.2 tests/collector-upgrade.test.mjs
    28.9    1    28.9 tests/kordrun-recovery.test.mjs
    28.8   12    13.5 tests/kordrun-guard.test.mjs
    28.5   13     5.1 tests/plugin.test.mjs
    28.3   30    28.2 tests/device-scope.test.mjs
    26.6   23     3.6 tests/ci-inventory.test.mjs
    24.8   22     8.4 tests/release.test.mjs
    23.1   12     4.9 tests/legacy-capture.test.mjs
    22.5    2    22.4 tests/kordrun-collector-ownership.test.mjs
    21.5   19     7.6 tests/machine-local.test.mjs
    20.8   14     6.0 tests/rename-compat.test.mjs
    14.3   78     4.5 tests/permissions-settings.test.mjs
    12.3    3     9.9 tests/kordrun-stall.test.mjs
    11.6   48     3.3 tests/plugin-install.test.mjs
    11.5    2     6.5 tests/package.test.mjs
    11.3    1    11.3 tests/kordrun-plugin-only.test.mjs
    10.0  207     2.5 tests/config-loader.test.mjs
     9.4    4     3.6 tests/historical-resume.test.mjs
     5.4   49     1.9 tools/workflow/agent-audit.test.mjs
     4.8   12     1.9 tests/plugin-replace.test.mjs
     4.1   14     1.4 tests/tar-reader.test.mjs
     2.4   11     0.8 tests/collector-version.test.mjs
     1.9    9     0.6 tests/validator-profiles.test.mjs
     1.7   14     1.5 tests/permission-profile.test.mjs
     1.1    5     0.4 tests/outcome-record.test.mjs
     0.5   10     0.5 tests/dayflow-equality.test.mjs
     0.5   25     0.1 tests/config-v2.test.mjs
     0.2   18     0.1 tests/config-contract.test.mjs
     0.1   10     0.1 tests/compat.test.mjs
     0.1    2     0.0 tests/collector-marker.test.mjs
     0.1   33     0.0 tests/progress-classifier.test.mjs
     0.0   17     0.0 tests/config-json.test.mjs
     0.0   20     0.0 tests/command-render.test.mjs
     0.0   11     0.0 tests/dayflow-live.test.mjs
     0.0    1     0.0 tests/shell-probe.test.mjs
```

## Linux per-file sums

```
tests 1552 sum_s 681 unmatched 253 28s
    69.0   63    20.2 tests/config-runtime.test.mjs
    65.1  135    30.2 tools/workflow/collector.test.mjs
    52.3   31     4.7 tests/override-runtime.test.mjs
    48.4   18     7.4 tests/profile-record.test.mjs
    45.3   23     7.7 tests/verify-run.test.mjs
    31.1    1    31.1 tests/kordrun-cli.test.mjs
    30.6    5    30.6 tests/kordrun-permissions.test.mjs
    26.9    1    26.9 tests/collector-upgrade.test.mjs
    26.4    2    23.8 tests/bookkeeping-replay.test.mjs
    23.6   22     4.5 tests/dispatch-profile.test.mjs
    21.4   11     6.1 tests/ci-readiness.test.mjs
    20.7   64    19.6 tests/verification-route.test.mjs
    18.4   12     7.3 tests/kordrun-guard.test.mjs
    17.6   14     4.0 tests/ci-wait.test.mjs
    14.7   33     0.9 tests/profile-report.test.mjs
    14.7    1    14.7 tests/kordrun-recovery.test.mjs
    14.5   13     1.8 tests/progress-runtime.test.mjs
    14.0   22     5.1 tests/release.test.mjs
    11.2    7     9.8 tests/verification.test.mjs
    10.2    8     2.5 tests/batch-record.test.mjs
    10.0    3     8.9 tests/kordrun-stall.test.mjs
     6.9    1     6.9 tests/kordrun-plugin-only.test.mjs
     6.8   13     1.9 tests/delivery-context.test.mjs
     6.8    2     6.8 tests/verification-dayflow-shape.test.mjs
     6.3   16     1.3 tests/legacy-cli.test.mjs
     6.2   30     6.2 tests/device-scope.test.mjs
     6.2   12     1.5 tests/route-record.test.mjs
     6.1   53     0.4 tools/workflow/workflow.test.mjs
     6.0    2     3.6 tests/package.test.mjs
     5.2    2     5.2 tests/kordrun-collector-ownership.test.mjs
     5.2   48     1.1 tests/plugin-install.test.mjs
     4.3   12     0.6 tests/legacy-capture.test.mjs
     3.6   13     1.3 tests/plugin.test.mjs
     3.5   14     0.9 tests/rename-compat.test.mjs
     3.3   23     0.5 tests/ci-inventory.test.mjs
     3.2   14     1.0 tests/tar-reader.test.mjs
     2.7   19     0.9 tests/machine-local.test.mjs
     2.6   49     1.7 tools/workflow/agent-audit.test.mjs
     2.2  207     0.2 tests/config-loader.test.mjs
     1.9   12     1.0 tests/plugin-replace.test.mjs
     1.7    4     0.6 tests/historical-resume.test.mjs
     1.0   11     0.4 tests/collector-version.test.mjs
     1.0   14     0.9 tests/permission-profile.test.mjs
     0.5    9     0.2 tests/validator-profiles.test.mjs
     0.4   25     0.1 tests/config-v2.test.mjs
     0.4   78     0.0 tests/permissions-settings.test.mjs
     0.1   10     0.1 tests/dayflow-equality.test.mjs
     0.1    5     0.0 tests/outcome-record.test.mjs
     0.1   18     0.0 tests/config-contract.test.mjs
     0.1    2     0.0 tests/collector-marker.test.mjs
     0.1   10     0.1 tests/compat.test.mjs
     0.0   33     0.0 tests/progress-classifier.test.mjs
     0.0   17     0.0 tests/config-json.test.mjs
     0.0   20     0.0 tests/command-render.test.mjs
     0.0   11     0.0 tests/dayflow-live.test.mjs
     0.0    1     0.0 tests/shell-probe.test.mjs
```
