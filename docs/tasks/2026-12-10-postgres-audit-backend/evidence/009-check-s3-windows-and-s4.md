# Full check at S3 on Windows, and the S4 scoped reruns

## Windows full check at S3
Snapshot S3: fingerprint 649e3b97aba3e293cafb0689e04d346ef0226566f5fc33f4f6d5d65817566346 (evidence/008).
Environment: Windows 11, Windows Node and npm. No local PostgreSQL server binaries, so the real-PostgreSQL files skipped
(53 "no PostgreSQL server binaries" messages). KORDRUN_TEST_PG was not set.
Command: `npm run check`. Started 2026-12-10T12:28:22Z, finished 13:02:56Z, exit 1.
Summary: tests 2232, pass 2125, fail 1, skipped 106.
Only failure: tests/verify-run.test.mjs "verify run: commands without expected_minutes use --timeout-minutes (default 60)
(criterion 20)". It also fails on main 77db725 on this machine (evidence/004), and it passed in the Linux full check at S2
(evidence/007). This change did not cause it.
The 12 stale-expectation failures from S1 are gone.

## S4 (decision 008)
The final review's (agents/028) minors m1 and m2, its nit and m3 were applied by the coordinator:
- tests/pg-harness.mjs: `fetchRetrySocket` retries only GET and HEAD; its comment was corrected, and its doc comment no
  longer displaces setupPostgres's.
- tests/audit-sync.test.mjs: the time bound was removed from the insecure-URL test, which keeps the
  `insecure-service-url` assertion.
- docs/WORKFLOW_PLATFORM_ROADMAP.md row 13 now states the scope of the docs review.
Fingerprint comparison with S3: only these three files changed. Snapshot S4:
ab5b5c7481a991158a2f35c31959d65e5314371b418bf0cf07de236bf13c27eb (evidence/010).
Scoped reruns at S4:
- Windows: tests/audit-sync.test.mjs 23/23.
- Linux (WSL, Node 22.23.5, throwaway PostgreSQL 18, require mode): audit-sync 23/23, audit-service 21/21, audit-schema
  14/14, audit-e2e-feature 11/11, audit-e2e-bug 8/8.
- `node tools/workflow/validate.mjs`: valid.
No other test reads the roadmap. All other files are unchanged since the S3 Windows and S2 Linux full checks; between S2
and S4 only the files listed in evidence/007 and here changed.
