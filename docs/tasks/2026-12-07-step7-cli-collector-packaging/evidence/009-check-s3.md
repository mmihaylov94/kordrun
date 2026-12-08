# Evidence 009: `npm run check` on snapshot S3 (0d6df93), Windows and WSL

Both runs used fresh clones of commit 0d6df93 and ran at the same time on one machine. Logs (local only): the
coordinator's scratch files `check-win-s3.txt` and `check-wsl-s3.txt`, not committed. Content fingerprint:
evidence/008-content-s3.json (`9cf6f556a7e19733362ea542405e449f2a7d756ce4349044c0c124515bc40055`).

| Platform | Node | Result | Tests | Duration |
| --- | --- | --- | --- | --- |
| WSL2 Ubuntu (clone in the WSL filesystem) | 22.23.5 | exit 0 | 1502: 1462 passed, 0 failed, 40 skipped | 415 s (test runner) |
| Windows 11 (clone in the scratch directory) | v26.13.1 | exit 0 | 1521: 1476 passed, 0 failed, 45 skipped | 1298 s |

- The Linux package test that runs `check` with `--no-collector` and asserts exit 7 without it passed on WSL.
- The MA1 collector-started test and the step 6 package test, the two S2 Windows failures, passed on Windows.
- `npm run validate` passed on both, before the tests.
- The Windows duration was measured with the WSL run sharing the machine. The hosted Windows job has a 15-minute
  timeout (MA5); its duration is measured on the pull request.
