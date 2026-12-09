# Check runner (D022, W-tests, resume): sole runner on snapshot 2

Snapshot 2: fingerprint dd64f5a653cf7d4c235d60fd3709651539ab0a6297ec4b73a1143747f39b3329, manifest evidence/002-content-manifest.json, delta from snapshot 1 in
evidence/002-manifest-delta.json (repair round 1: code, tests and docs changed, so the earlier full run is not
reusable). Non-audit writes are frozen; edit nothing. Same procedure as agents/014-check-runner-prompt.md:
fingerprint before (must equal the value above), `npm run check` once in the foreground, fingerprint after; report
exit status, summary counts, failing and skipped test names with reasons, the replay table verbatim, environment.
If the earlier collector test `AC-13: an update that dies after app-renamed ...` fails again, report its output
excerpt (status, port_conflict note) verbatim; do not rerun anything.
