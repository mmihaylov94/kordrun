# Full check at S2 on Linux, and the S3 correction

## Linux full check at S2
Snapshot S2: fingerprint 7b002927eaf49353c622eb1534afcb65ca27a9f49406a66579374c3a4ec09b62 (evidence/006).
Environment: WSL2 Ubuntu, Linux x86_64. Node v22.23.5 and its own npm 11 from the mise install, put first on PATH and
checked to run as `linux` (the earlier S1 attempt had used the Windows npm through interop; evidence/004). A throwaway
PostgreSQL 18 cluster (evidence/001), KORDRUN_TEST_PG=require, CI unset.
Command: `npm run check` in the repository. Started 2026-12-10T12:15:30Z, finished 12:24:08Z, exit 1.
Summary: tests 2212, pass 2170, fail 1, skipped 41, duration 516848 ms. No file reported "no PostgreSQL server binaries".
The verify-run test that fails on this Windows machine (evidence/004) passed on Linux.

Failure: tests/audit-service.test.mjs "credential list shows key IDs and labels, and revoke makes the credential fail with
401 credential-revoked". `fetch failed` (TypeError from undici) on the GET right after `credential revoke`. The service kept
running and the later tests in the same file passed. Five earlier runs of this file passed (evidence/002 and 005, agents/013,
014, 016).

Probable cause, not confirmed: the test runs CLI commands with spawnSync, which blocks its event loop for several seconds,
longer than the service's 5 s keep-alive timeout. A reused keep-alive socket can then be closed by the service just as
the next request is written. A local reproduction attempt (scratch script: separate-process server, spawnSync block,
second fetch) did not trigger the error in six tries. The underlying error code was not captured.

## S3 correction (decision 007)
tests/pg-harness.mjs gains `fetchRetrySocket`, which retries a fetch once only when the cause code is UND_ERR_SOCKET or
ECONNRESET. Any other error is rethrown unchanged. The harness `api()` helper and the audit-service `http()` helper use it.
Fingerprint comparison with S2: only tests/audit-service.test.mjs and tests/pg-harness.mjs changed.
Snapshot S3: fingerprint 649e3b97aba3e293cafb0689e04d346ef0226566f5fc33f4f6d5d65817566346 (evidence/008).

Scoped Linux reruns at S3 (same environment, run directly with node):
- tests/audit-service.test.mjs, twice: 21 tests, 21 pass each time.
- tests/audit-schema.test.mjs: 14 tests, 14 pass.
- tests/audit-e2e-feature.test.mjs: 11 tests, 11 pass.
- tests/audit-e2e-bug.test.mjs: 8 tests, 8 pass.
These are the only files that import the changed helper, so the rest of the S2 Linux result still holds at S3.
