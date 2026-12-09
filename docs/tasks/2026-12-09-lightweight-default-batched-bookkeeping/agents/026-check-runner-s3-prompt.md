# Check runner (D026, W-tests, resume): final snapshot 3

Snapshot 3 (final code): fingerprint a6a62a67b36b3e99059dc6c5466223b00a8659ac026ad22732800d919a05b1d5, manifest evidence/003-content-manifest.json, delta from snapshot 2 in
evidence/003-manifest-delta.json (repair round 2 code, tests and docs). Non-audit writes are frozen; edit nothing.
Same procedure as agents/014-check-runner-prompt.md: fingerprint before (must equal the value above), `npm run check`
once in the foreground, fingerprint after; report exit status, summary counts, failing and skipped tests with reasons,
the replay table verbatim, environment. For any failure in the collector/kordrun lifecycle suites, report the output
excerpt (exit, port_conflict note) verbatim. Do not rerun anything.
