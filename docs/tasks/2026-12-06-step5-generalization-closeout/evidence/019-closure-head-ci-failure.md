# Hosted CI failure on the audit closure head and its cause

Observed by the coordinator on 2026-12-06 with `gh pr checks 10`, `gh run list --commit` and `gh run view --log-failed`.

- PR [#10](https://github.com/mmihaylov94/kordrun/pull/10) head `141857f49267673a3ed2a54c6ea014726c5e19aa`, the audit closure
  commit that adds only task-audit files on top of `97b03a3`. The PR was still a draft.
- Run [47703572682](https://github.com/mmihaylov94/kordrun/actions/runs/47703572682) "Kordrun tooling CI" (`pull_request`): failure.
  - "Workflow tooling checks (Linux)": SUCCESS ([job](https://github.com/mmihaylov94/kordrun/actions/runs/47703572682/job/146252863108)).
  - "Workflow tooling checks (Windows)": FAILURE ([job](https://github.com/mmihaylov94/kordrun/actions/runs/47703572682/job/146252863398)):
    1259 tests, 1237 pass, 1 fail. `not ok 745 - RC-11 / M2 install refuses when the hooks cannot find the data
    (mismatch) or cannot resolve a user store (coded error), naming variables and no values`, error
    `mismatch: no value in the message` at `tests/rename-compat.test.mjs:276`.
- The same test code passed on `97b03a3` (evidence/018).

Cause: a flaky assertion, not a product defect. `canaryPath` (`tests/step5-fixtures.mjs:44-47`) builds
`<tmp>/kordrun-canary-XXXXXX/canary-<label>-x7q2/store`. The `mismatch` case echoes the data directory `b` and
forbids the substring `canary-a`, which the random suffix of `b` produces whenever it starts with `a`. The test
writer reproduced it deterministically by forcing the suffix (agents/036-test-writer-rc11-result.md) and fixed it
by forbidding the full label token `canary-<label>-x7q2`. No value leaked: the echoed path is the caller's own flag
value, which the test expects to be echoed.

The Dayflow PR #21 head `5d4c7a2` is unaffected (evidence/018).
