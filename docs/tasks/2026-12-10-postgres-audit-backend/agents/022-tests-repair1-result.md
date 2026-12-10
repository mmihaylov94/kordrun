# D022 result (partial): the worker stopped at the account usage limit

The worker returned no text before the same usage-limit error. Coordinator inspection of the files it left:
- M2: `fetch-depth: 0` in all three checkouts of .github/workflows/workflow-tools.yml; tests/audit-optout.test.mjs and
  tests/audit-invariants.test.mjs define `mustHaveBase()` (CI set or KORDRUN_TEST_PG=require).
- M1: `isLoopbackHost` vectors and "an http:// service_url on a non-loopback host is refused without sending a request" in
  tests/audit-sync.test.mjs.
- Minor 3: the crash-window (e) test asserts one document post in the next round.
- Stale S1 expectations: tests/config-loader.test.mjs AC-1 ([1, 2, 3]) and R-03a (version 4, message lists 1, 2, 3);
  tests/plugin-install.test.mjs changed in two lines.
Not done: the credential out-write failure test, sent as a follow-up message after the worker had already stopped.
The worker did not report test runs; the coordinator runs them (evidence/005).
