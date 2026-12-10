# D026 full report (the result file holds only the worker's later one-line note)

D016, D022 and D026 are done, and every file I edited or ran passes. I ran each Windows file once with `node --test`. The audit-schema runs used WSL node, as the brief asked. "Skipped" in the table is the runner's skipped count.

| File | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `tests/audit-sync.test.mjs` | 23 | 23 | 0 | 0 |
| `tests/audit-optout.test.mjs` | 8 | 8 | 0 | 0 |
| `tests/audit-invariants.test.mjs` | 20 | 20 | 0 | 0 |
| `tests/config-loader.test.mjs` | 385 | 383 | 0 | 2 |
| `tests/plugin-install.test.mjs` | 77 | 70 | 0 | 7 |
| `tests/audit-service-unit.test.mjs` | 31 | 31 | 0 | 0 |
| `tests/audit-schema.test.mjs` (WSL, `KORDRUN_TEST_PG_BIN`) | 14 | 14 | 0 | 0 |
| `tests/audit-schema.test.mjs` (WSL, `PGBIN` only) | 14 | 14 | 0 | 0 |

- **M2 (base commit):**
  - In `.github/workflows/workflow-tools.yml` I added `fetch-depth: 0` to all three checkouts: Linux and the two Windows jobs.
  - In `tests/audit-optout.test.mjs` and `tests/audit-invariants.test.mjs`, a missing commit 77db725 now fails the test when `CI` is set or `KORDRUN_TEST_PG` is `require`. It only skips on ad-hoc local runs.
- **M1 (loopback):** `isLoopbackHost` exists now. The vectors in the brief pass, and so does the check that an `http://` URL on a non-loopback host is refused without a request.
- **Minor 3 (torn ack):** the torn-ack test now asserts that exactly one document post follows, so the next sync acknowledges in one round.
- **Stale S1 expectations:**
  - `tests/config-loader.test.mjs` now expects supported versions `[1, 2, 3]`. R-03a uses version 4, and the message expects "supported: 1, 2, 3".
  - `tests/plugin-install.test.mjs` adds the v3 schema and the four runtime files (`audit-central-config`, `audit-hash`, `audit-sync`, `task-files`) to its closed file set.
- **R1:** the insecure-URL test now requires `insecure-service-url` in the sync output and a time under 4 s, and the regex that could never match is gone.
  - It would fail without the `isLoopbackHost` check in `httpJson`. The sync would then try to connect to 10.255.255.1, which ends in `network` or `connect-timeout` after at most 5 s, and neither contains `insecure-service-url`. I reasoned this through and did not run it, because I may not edit `tools/**`.
- **R2:** `tests/pg-harness.mjs` now captures `KORDRUN_TEST_PG_BIN` and `PGBIN` at module load, before `loadPg()` scrubs the `PG*` variables. The `PGBIN`-only run passes.
- **Credential out-file tests:** these were already in `tests/audit-service-unit.test.mjs` when I got to them. They cover a normal write with one fsync, and a failing write and a failing fsync after the commit. For both failures they check that the file is removed, one `out-write-failed` revocation is inserted, and the error is exit 1 with only `key_id` and `revoked` in its details. I changed nothing there, and they pass.
- **Missing from the brief:** exact `isLoopbackHost` export timing. It existed by the time I ran the tests.
- **Skills:** none were listed in the brief.

I never connected to a database named `kordrun`.
