# D005 result (W-impl-release, I1)

Saved by the coordinator from the completion notification text.

I implemented the I1 slice and kept to my owned files. The two required existing test files pass unmodified, and `npm run release:pack` built and verified a real tarball on Windows. I did not run `npm run check`, and the new test files from the test writer have not been run.

## Files changed
- `package.json`:
  - version `0.3.0-dev.0`, `bin` set to `bin/kordrun.mjs`, and `files` now includes `bin/`, `tools/cli/*.mjs` and `claude-plugin/`.
  - **I also added `kordrun-release.json` to `files`. The brief didn't list it, but without it npm never packs the manifest.**
  - New `release:pack` script, and the 9 new test files appended to `test`.
  - Still `private: true`, with no lifecycle scripts and no dependencies; existing scripts are kept.
- `scripts/release-pack.mjs` (new): follows R2 D5 steps 1–9. It also checks the packed tarball itself with `checkTarball`. npm runs offline, with scripts off, with empty user and global config files, a private cache inside the staging folder and an unreachable registry. The staging folder is always removed afterwards.
- `tools/cli/errors.mjs`, `compat.mjs`, `release.mjs`, `tar.mjs` (new): the R2 section 2 signatures, reasons and schemas.
- `scripts/plugin-package.mjs`: adds `replacePlugin`, `removePlugin` and `restorePlugin`. Existing functions are unchanged.
- `.github/workflows/workflow-tools.yml`: a new step after the plugin step, on both jobs. It runs `npm run --silent release:pack | tail -n 1`, re-hashes the tarball, checks it against the sidecar and prints the `Kordrun release: ...` line. Job names are unchanged.

## Additions to the settled interfaces
No signature was changed; these are optional additions:
- **Error class:** `KordrunError` can be built as `(reason, message, component?)` or `({reason, message, component})`. The component defaults from the R2 reason table. Helpers: `fail`, `fromPluginError`, `toRefusal`.
- **Release module:**
  - `computeSourceMap` takes an optional third argument `{baseVersion}`.
  - `stageRelease` takes an optional `now`; `verifyPackage` takes `rebuildPlugin`, on by default.
  - Extra exports: `parseManifest`, `computeSourceMapFromBuffers` and `buildManifest`, plus small helpers.
  - `release.json` in the store is the manifest plus `staged_at` and `tarball` (`{file, sha256}` or null).
- **Plugin exports:**
  - `renameWithRetry` is now exported, with no behaviour change.
  - `replacePlugin` takes optional `onStep` (called after `plugin-retired` and `plugin-published`, for I2's checkpoint), `deviceOf` and `publishOps`.
  - `removePlugin` also returns `unchanged` and `retired_deleted`; `restorePlugin` also returns `unchanged` and `source`.
- **Hash projection of `package.json`:** the whole object with the version set to the base version and keys sorted. R1 had listed a subset of fields.
- **Collector file list:** `release-pack` uses I2's exported `COLLECTOR_APP_FILES`, with a built-in copy as fallback.

## Release-pack JSON line (last run)
```
{"schema_version":1,"kind":"kordrun-release-tarball","file":"kordrun-0.3.0-dev.0.r0cb29cc35f4d.tgz","version":"0.3.0-dev.0.r0cb29cc35f4d","base_version":"0.3.0-dev.0","release_hash":"0cb29cc35f4df219a7464a1be5538d4d99760440fe71072fdb5277db763410a1","plugin_version":"0.2.0-dev.0.503072ae3799","plugin_source_hash":"503072ae3799ecf08f439441b8b3f92e739b2c1b54d405000abe6c444363465e","collector_version":"1.1.0+e4d49fc6203c","tarball_sha256":"2224b08104be66fc93bb9b87c911831c966e98263369bed1fbe971820cf97b2d","file_count":171,"tarball":"dist/kordrun-0.3.0-dev.0.r0cb29cc35f4d.tgz","sidecar":"dist/kordrun-0.3.0-dev.0.r0cb29cc35f4d.tgz.json"}
```
This hash is only a snapshot. I2's and the test writer's files were still changing, `bin/` did not exist yet, and I edited `release-pack.mjs` once more afterwards to use `COLLECTOR_APP_FILES`. That file is in the source map, so a rerun will give a different hash.

## Verification
- **Required tests:** `node --test tests/plugin-install.test.mjs tests/package.test.mjs` (through npm): 71 passed, 0 failed, 7 skipped (POSIX-only cases).
- **Tarball contents:** an independent `tar -tzf` listing gives 171 entries, equal to the manifest's `files` plus the manifest itself. The script's own `npm pack --dry-run --json` comparison also passed. `sha256sum` matches the sidecar. There are no `docs/tasks`, `.kordrun`, `.dayflow`, `dist` or `acceptance` entries.
- **Install from the tarball:** an offline `npm install -g --prefix` into my scratchpad (empty npm config, private cache), using the earlier run's tarball:
  - `verifyPackage` passes; a wrong hash gives `release-mismatch` and an edited file gives `content-changed`.
  - `checkTarball` passes; a wrong sha256 gives `tarball-sha256-mismatch`.
  - `stageRelease` with the tarball works and a second call reports unchanged; `listReleases` and `readRelease` work; an unknown version gives `release-not-retained`.
- **Plugin exports:** a scratch smoke test covered:
  - replace with steps in order, the identical-candidate no-op, `plugin-unmanaged-version`, and `content-changed` for an edited copy (replace and remove);
  - restore from the fallback artifact, and from the retired copy after a simulated crash;
  - remove cleaning up fully.
- **CI step:** its `node -e` script ran locally against the sidecar and printed the line correctly.

## A4 and A6
- **A4:** `validate.mjs` has no rule affected by `bin/` or `tools/cli/`, so it is unchanged.
- **`.gitignore`:** unchanged. `claude-plugin/` only ever exists in the staging folder, and `dist/` is already ignored.
- **A6:** holds. npm packed every `claude-plugin/` file, including `.claude-plugin/plugin.json` and the nested `package.json`, so the bundle fallback was not needed.

## Limitations
- **`kordrun check` trusts part of the candidate's manifest:** the `compat`, `plugin` and `collector.version` fields of a candidate tarball are not tied to `release_hash`. After install, `verifyPackage` does tie the plugin to the sources by rebuilding it. It compares `compat` and the collector version only when verifying the CLI's own package.
- **Store contents:** `release.json` in the Kordrun home is protected only by the per-file hashes it records. `readRelease` does not recompute the collector version, so a future change to that algorithm won't break rollback.
- **`release-mismatch` covers two cases:** a wrong expected hash, and sources that hash differently from what the manifest states.

## Not verified
- The `bin/kordrun.mjs` shims, because the file didn't exist during my runs.
- Linux or WSL, hosted CI, and A2 (whether tarballs are byte-identical across operating systems).
- The test writer's new test files.
- Integration with I2's `lifecycle` and `main`.

The scratchpad has been deleted. `dist/` (ignored) still holds the last tarball and its sidecar.
