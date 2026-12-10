Both e2e files now pass against real PostgreSQL in WSL. I ran each once, after the D016 changes.

| File | Tests | Pass | Fail |
|---|---|---|---|
| `tests/audit-e2e-bug.test.mjs` | 8 | 8 | 0 |
| `tests/audit-e2e-feature.test.mjs` | 11 | 11 | 0 |

- **URL fix:** in `tests/pg-harness.mjs`, `centralProject()` now keeps the current service URL. `setUrl()` updates it, and `api()` reads it, so the calls after the outage restart reach the restarted service. This was the cause of the six `fetch failed` failures.
- **Debug output removed:** the `sync output:` logging is gone from `tests/audit-e2e-feature.test.mjs`. The `RECORD` print is gone from `tests/audit-e2e-bug.test.mjs`.
- **fsync edit:** no failure looked related to the runtime implementer's `task-record.mjs` and `task-files.mjs` edit.
- **Implementation defects:** I found no new ones. The earlier `parseRecord` defect no longer shows up in these runs.

The Bash call returned exit code 1 only because my last `grep -E '^not ok'` found no failures to print.
