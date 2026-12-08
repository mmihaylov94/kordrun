# Evidence 004: `npm run check` on snapshot S1

- Snapshot: S1, content fingerprint d58743bc198a700ad215e680145da2f77bdda623a23e88968a11c8ac79514a36
  (evidence/003-content-manifest.json). Not a delivery snapshot: review repair round 1 follows.
- Environment: Windows 11 Home 10.0.26300, Node from nvm4w, Git Bash; run by the coordinator, 2026-12-08 12:56-13:21
  (+02:00), with other load on the machine.
- Command: `npm run check` (validate, then the full `node --test` list including the three new permissions files).
- Result: exit 1. tests 1675, pass 1626, fail 1, skipped 48, cancelled 0, duration 1501.8 s.
- The one failure: `tests/kordrun-recovery.test.mjs` "AC-13: an update that dies after app-renamed is restored by
  kordrun recover, whole release and nothing left behind" (step 7 test, file unchanged by step 8). Its final `status`
  returned exit 4 with the restored collector `stopped`/`healthy: false` and history `recovered-restored`; the test
  took 28.2 s under load.
- Isolated rerun: `node --test --test-name-pattern="app-renamed" tests/kordrun-recovery.test.mjs` exit 0, 2/2 pass,
  the failing case in 10.3 s.
- Classification: load-dependent timing flake in a step 7 collector-restart test, not a step 8 regression. The step 8
  lifecycle change (records warning and home entries in `remove`) is not on the update or recover path. The full check
  is run again on the final snapshot; this run does not close the gate.
- All permissions tests (permission-profile, permissions-settings, kordrun-permissions) passed; their skips are the
  POSIX-only and symlink (EPERM) cases.
