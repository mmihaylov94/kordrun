# Check runner (D030, W-tests, resume): CI-fix snapshot 4

Snapshot 4 (after the hosted Linux CI failure fix): fingerprint 016f597f78debc23e8492116bfdb77ee71c8579371ccff338e045457d0e25106,
manifest evidence/007-content-manifest.json, delta from snapshot 3 in evidence/007-manifest-delta.json
(process-runner symlink resolution and `sh` label, D028 regression test, two doc lines). Context: evidence/005-ci-linux-failure.md,
evidence/006-wsl-linux-reproduction.md (coordinator's WSL Ubuntu `npm run check` on the same content: exit 0, 1926/1967 pass).
Non-audit writes are frozen; edit nothing.
Same procedure as agents/014-check-runner-prompt.md on this Windows machine: fingerprint before (must equal the value above),
`npm run check` once in the foreground, fingerprint after; report exit status, summary counts, failing and skipped tests with
reasons, the replay table verbatim, environment. For any failure in the collector/kordrun lifecycle suites, report the output
excerpt (exit, port_conflict note) verbatim. Do not rerun anything.
