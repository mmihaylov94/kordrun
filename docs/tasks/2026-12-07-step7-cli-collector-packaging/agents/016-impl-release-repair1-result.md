<!-- Coordinator note: W-impl-release (runtime ab276aab1b84d646e) result for D016, saved from the task notification text as returned (the background output file is empty). -->

Repair round 1 (decision 006 and m1) is done, with no commits. HR-01..04 now pass. Release, tar and compat tests have 3 failures: one is expected and is the test writer's to update, and two come from other agents editing the live checkout between builds, not from my code.

## Files changed
- `tools/workflow/project-context.mjs`: `changedSources` reports `shared` only when the shared defaults sha256 differs or the shared source is missing on one side. A label-only difference is no longer a change, and both sides missing is still no change. JSDoc updated.
- `tools/workflow/verification.mjs`: `sameSources` compares the shared sha256 instead of the label. JSDoc updated. I left two other places as they are:
  - Line 83 (`configurationReference`) only records the label.
  - Line 396 checks evidence against its own referenced record, which is an integrity check, not change detection.
  - No other place in `tools/workflow/` compares the label to detect a change.
- `tools/cli/release.mjs`:
  - `release_hash` now also covers `{compat, collector_version}`, through a synthetic source-map entry named `:release-identity`. Its text is stable JSON with keys sorted. No packed file name can contain `:`, so it cannot collide.
  - `computeSourceMap` and `computeSourceMapFromBuffers` take a new `identity` option. New exports: `IDENTITY_ENTRY`, `releaseIdentity(manifest)`, `identityText`, `collectorVersionFromBytes` and `checkCollectorIdentity`.
  - `verifyPackage` hashes with the identity entry and recomputes the collector version from the packaged app files.
- `tools/cli/tar.mjs`: `checkTarball` hashes with the identity entry and recomputes the collector version from the tarball entries. It uses the F-05 algorithm on the LF, no-BOM text of `COLLECTOR_APP_FILES`. It also accepts an expected release hash.
- `scripts/release-pack.mjs`: computes the collector version before the hash and binds `{COMPAT, collector_version}` into it. It refuses to build if `collector.mjs` and `release.mjs` compute different collector versions, or if the manifest differs from the hashed identity.
- `tools/cli/compat.mjs`: unchanged. I2's brief has `check` reuse `switchPreflight` and `initPreflight` and asks nothing of me, so MA3 needs no change from me.

I kept `digest_algorithm: "canonical-lf-v1"`, since nothing has been released. Every S1-era tarball now fails verification under the new definition.

## New `checkTarball` option and reason codes
`checkTarball(file, { expectSha256?, expectReleaseHash? })`. `releaseHash` is accepted as an alias for `expectReleaseHash`. The value is 64 hex characters in any case.

| Case | Reason |
| --- | --- |
| Malformed expected hash | `usage` |
| Expected hash differs from the tarball's `release_hash` | `release-mismatch` |
| Manifest-only edit of `compat` or `collector.version` (the hash no longer recomputes) | `release-mismatch` |
| `collector.version` differs from the version recomputed from the packed files, or the collector file set is not `COLLECTOR_APP_FILES` | `release-manifest-invalid` |

A scratch run on a frozen build confirmed every row. It also showed the remaining gap: a tarball re-hashed consistently after a `compat` edit passes `checkTarball` with no expected hash, and is refused with `release-mismatch` once the expected hash is given. So the hash from CI is the trust anchor.

## Test commands
- `node --test tests/historical-resume.test.mjs`: 4 passed, 0 failed.
- `node --test tests/config-runtime.test.mjs`: 102 passed, 0 failed. RT-25 passes because the test writer has already updated it to decision 006.
- `npm exec --offline -- node --test tests/release.test.mjs tests/tar-reader.test.mjs tests/compat.test.mjs`: 43 passed, 3 failed.
  - "release_hash is the canonical digest of the LF/no-BOM source map…" is expected to fail. It hashes `computeSourceMap(...)` without the identity entry. The test writer needs to pass `{ baseVersion, identity: release.releaseIdentity(manifest) }` (`tests/release.test.mjs:116-120`).
  - "building the same content again…" and "CRLF line endings and BOMs…" failed only because the release builds are cached per process and read the live checkout at different times while other agents were editing packed files. Three frozen copies of one snapshot, one of them with CRLF and BOMs, packed to the same `release_hash` (`12c24682…`), plugin hash and collector version. These two should pass on a frozen checkout.

## Not done or open
- The MA5 build cache is not in place yet, so the rebuild tests stay sensitive to concurrent edits until the checkout is frozen.
- **Scratchpad slip from wave 1:** the scratchpad is shared with other agents. During wave 1 my cleanup ran `rm "$S"/*.mjs` there, which may have deleted another agent's scratch `.mjs` files that existed at that moment. This round I deleted only my own four files.
