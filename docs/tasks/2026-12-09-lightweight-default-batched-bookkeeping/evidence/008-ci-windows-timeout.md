# Hosted CI on head 5c6393a: Linux passes, the Windows job hits its time limit

- PR: https://github.com/mmihaylov94/kordrun/pull/16 (draft), head `5c6393acf22c069c0e7d2e343e5b93a98ccf33bb`.
- Run 48295023047: https://github.com/mmihaylov94/kordrun/actions/runs/48295023047
  - **Workflow tooling checks (Linux): success**, 11:47:56Z to 11:52:01Z (4 min 5 s).
    The 22 tests that failed on `9ef0a17` pass.
    Job: https://github.com/mmihaylov94/kordrun/actions/runs/48295023047/job/148272047956
  - **Workflow tooling checks (Windows): cancelled**, 11:47:55Z to 12:03:07Z (15 min 12 s).
    Job: https://github.com/mmihaylov94/kordrun/actions/runs/48295023047/job/148272047778
    - No test failed. The last test line is `ok 1237 - AC17 the Dayflow-shaped fixture is self-contained`, followed by
      `##[error]The operation was canceled.` (12:03:03Z).
    - The job declares `timeout-minutes: 15` (`.github/workflows/workflow-tools.yml:23`).

## Windows job durations against the 15-minute limit

| run | head | Windows job |
| --- | --- | --- |
| 48144301118 (step 8 CI evidence) | — | 9 min 17 s, success |
| 48182571416 (PR #15) | — | 14 min 11 s, success |
| 48243128284 (PR #15, final) | — | 13 min 46 s, success |
| 48283272492 (this PR) | `9ef0a17` | 14 min 0 s, success |
| 48295023047 (this PR) | `5c6393a` | 15 min 12 s, cancelled at the limit |

- The suite has been within about a minute of the limit since PR #15. This PR's new suites add Windows time, and the
  last run went past the limit.
- The fix in `5c6393a` changes only shell lookup and a label, so it is not the cause.
- Earlier audits named this risk. In step 7, the outcome said: "If that job times out, the timeout or the suite split
  has to change." A rerun of the same head would very likely hit the limit again, so the job timeout is raised instead.
