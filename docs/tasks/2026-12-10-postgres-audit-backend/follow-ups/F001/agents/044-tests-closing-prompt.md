# F001 test hardening after the closing review (D044, W-tests)

The closing review (agents/043-reviewer-closing-result.md) closed the finding set and raised two test-only items. Edit
only tests/audit-sync.test.mjs:
- Minor: the N2 test's wall-clock limit of 4.5 s includes starting a child process and may flake on loaded Windows CI
  shards. The code before the fix took at least 15 s (three files at 5 s each). Raise the limit to 12 s in both
  variants, so the test still fails on that code.
- Nit: the N1 test accepts `rejected || last_error`. Assert instead that the 401 leaves `rejected.retained === true`
  and that the outbox batch file is still present.
Do not change production code. Run tests/audit-sync.test.mjs once on Windows, and report the counts and the exact
changes.
