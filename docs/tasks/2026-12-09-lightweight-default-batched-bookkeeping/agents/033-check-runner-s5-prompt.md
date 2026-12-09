# Check runner (D033, W-tests, resume): scoped check on snapshot 5

Snapshot 5: fingerprint 20e82f5358290460d599dcff55f497db4e0da73675b8f0ad96bac2e2c94b323d, manifest evidence/009-content-manifest.json, delta from snapshot 4 (which passed your full
Windows `npm run check`, D030) in evidence/009-manifest-delta.json. The only change is `timeout-minutes: 15` -> `30` in
.github/workflows/workflow-tools.yml (D032; context evidence/008-ci-windows-timeout.md). Non-audit writes are frozen; edit nothing.

Fingerprint before (must equal the value above), then run once each, in the foreground:
- `npm run validate`
- `node --test tests/ci-inventory.test.mjs tests/package.test.mjs tests/plugin.test.mjs tests/plugin-install.test.mjs`
  (the workflow file is in the release package list, so its hash changes)
Fingerprint after. Report exit statuses, counts, failures and skips with reasons. Do not rerun anything. Snapshot 4's full
results stand for every file this delta does not touch.
