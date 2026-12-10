# Test writer, repair round 1 (D022, W-tests)

## Changed behavior
Review findings accepted in decisions/004-review-dispositions.md; integrated check results at S1 in
evidence/004-check-s1-windows.md.

## Relevant files and required changes (your ownership plus the listed existing tests)
- M2: in .github/workflows/workflow-tools.yml make the base commit available in both checkouts (Linux and every Windows
  shard): `fetch-depth: 0` or a targeted fetch of 77db725 after checkout; in tests/audit-optout.test.mjs (status
  byte-identity) and the collector-identity recompute in tests/audit-invariants.test.mjs, turn "commit not in clone" into a
  failure when `process.env.CI` or `KORDRUN_TEST_PG === 'require'` is set (a skip remains only for ad-hoc local runs).
- M1: unit vectors for the runtime's new exported `isLoopbackHost` from tools/workflow/audit-sync.mjs (being written now
  by W-impl-runtime): true for 127.0.0.1, 127.1.2.3, localhost, ::1, [::1]; false for 127.example.com, 127.0.0.1.nip.io,
  10.0.0.1, example.com; and an http:// non-loopback service_url refused without sending a request.
- Minor 3: in tests/audit-sync.test.mjs the torn-ack case asserts that the next sync acknowledges in one round (no extra
  resend).
- Stale expectations from S1 (evidence/004): tests/config-loader.test.mjs "AC-1" (supported versions [1, 2, 3]) and
  "R-03a" (pick an unsupported version such as 4 so the test keeps its meaning) and tests/plugin-install.test.mjs closed
  artifact file set (add docs/workflow-config/project-config.v3.schema.json and tools/workflow/{audit-central-config,
  audit-hash,audit-sync,task-files}.mjs where the runtime list is enumerated). Do not weaken other assertions.

## Existing coverage
See your earlier reports (agents/012, 013, 016 results).

## Scoped test command
Run each edited file once on Windows (`node --test <file>`); the isLoopbackHost vectors after W-impl-runtime reports the
helper exists (if it does not exist yet when you finish, leave the test written and report it). Do not run the full
suite. Report exact counts.
