The `pg_ctl start` fix is correct and I have no blockers. There are three minor findings, none blocking. Gate: closed once both required hosted checks pass on the new head (read-only review, nothing run).

## The change
- **Correct for the confirmed cause** (`tests/pg-harness.mjs:193-196`). With `stdio: 'ignore'`, `postgres.exe` no longer inherits pipes that `spawnSync` waits on.
- **The timeout is consistent.** pg_ctl itself waits up to 60 s for the server (`-t 60`), inside the 120 s call timeout. If the call times out, the `catch` runs `stop()` (`:197`), and `pg_ctl stop -m immediate` cleans up a server that may already be running (`:179`).
- **No other behaviour changes.** Success is still decided by exit status 0 (`:152`).

## Diagnostics lost (minor m1)
- pg_ctl's stderr is no longer captured, so a failed start now reports only "pg_ctl failed (exit 1): " (`:152` reads `result.stderr`, which is now null).
- `server.log`, the only remaining diagnostic, is deleted by `stop()` (`:180`) before anyone can read it.
- Fix: before calling `stop()` in the catch at `:197`, add the last few lines of `server.log` to the error, with the existing password redaction. The cluster is throwaway and the role names are fixed, so nothing secret is exposed.

## Other calls that could hang the same way on Windows
| Call | Risk |
|---|---|
| `initdb` via `tool()` (`:184`) | Piped, no timeout. Its bootstrap `postgres.exe` exits before initdb, so it holds no pipes; the local Windows runs confirm this. Adding `timeout` would turn any future hang into a failure with output. |
| `pg_ctl stop` (`:179`) | Already `stdio: 'ignore'`. pg_ctl bounds itself (`-w`, default 60 s); the call has no timeout of its own. Safe. |
| `openssl` (`:158`) | Piped, no long-lived child. Safe. |
| Exit-handler schema drop (`:275`) | `stdio: 'ignore'`, 30 s timeout. Safe. |
| Service CLI `cli()` (`:302`) | Piped, but the service CLI starts no child processes, and it has a 120 s timeout. Safe. |
| `serve` (`:309`) | Async spawn, killed by `stop()`. Not affected. |
| `runtimeAsync` (`:355-359`) | Async, but it resolves on `close`, which waits for every holder of the pipes, and it has **no timeout** (minor m2). The runtime's git calls start no daemon, and the e2e files passed locally on Windows. But if something ever kept the pipes open (for example a git fsmonitor daemon on a runner that enables it), the shard would hang with no output, exactly like this incident. Fix: kill the child after a bound and resolve with a timeout status. |
| `gitStatus` (`:419`) | Uses the fixture's `gitTry`, a plain `git status`. Low risk. |

The four real-PostgreSQL test files contain no `spawnSync` or `execFileSync` calls of their own.

## The 15-minute Windows shard timeout (minor m3)
- **Measured locally (evidence/011):** `audit-service` 33 s, `audit-e2e-feature` 71 s, `audit-e2e-bug` 49 s; `audit-schema` was not timed.
- **Shard weights:** the estimates in `scripts/test-shards.mjs:56, 64, 73` (420, 240+90, 300 s) are far above these, so the static assignment is conservative.
- **Headroom:** even if a hosted runner is 2-3x slower, the largest addition (e2e-feature, about 3.5 min) on top of the earlier longest shard of about 7 min, plus `npm ci`, stays under 15 min (`.github/workflows/workflow-tools.yml:112`). The margin is moderate, not large.
- **Action:** replace the estimated weights with the hosted timings after this run, as the plan intends. Keep the limit at 15 for now.

## Gate
Closed on condition that both required checks (Linux, and the Windows aggregate of all four shards) pass on the new head. If a Windows real-PostgreSQL shard hangs again without output, m2 is the next suspect.

Project skills: none listed; none applied.
