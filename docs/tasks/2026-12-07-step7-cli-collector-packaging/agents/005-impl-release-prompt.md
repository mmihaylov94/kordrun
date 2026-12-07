# D005 implementer brief: I1 release, compatibility, plugin, package (W-impl-release, kordrun:implementer)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging`, repository c:\Users\mmiha\Programming\kordrun,
branch `feat/2026-12-07-step7-cli-collector-packaging`. Plan: R1 `agents/001-planner-result.md` amended by R2
`agents/004-planner-revision-result.md` (R2 wins where they differ). Request: `prompts/001.md`.

## You own (only these files)
- `package.json`: version `0.3.0-dev.0`, `"bin": {"kordrun": "bin/kordrun.mjs"}`, `files` adding `bin/`,
  `tools/cli/*.mjs` and `claude-plugin/` (present only in the release stage), script `release:pack`, and the
  `test` list extended with exactly these new files (they are written by the test writer in parallel; do not
  create them): `tests/release.test.mjs tests/tar-reader.test.mjs tests/compat.test.mjs
  tests/plugin-replace.test.mjs tests/collector-version.test.mjs tests/collector-upgrade.test.mjs
  tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/kordrun-guard.test.mjs`.
  Keep `private: true`, no lifecycle scripts, no dependencies. Keep existing scripts.
- `scripts/release-pack.mjs` (new; R2 D5 steps 1-9; output `dist/kordrun-<version>.tgz` plus sidecar
  `.tgz.json`, one JSON line on stdout; run through npm like `scripts/pack.mjs`; isolated from the user's npm
  config where possible: `--ignore-scripts --offline`).
- `tools/cli/errors.mjs`, `tools/cli/release.mjs`, `tools/cli/tar.mjs`, `tools/cli/compat.mjs` (new; R2 section 2
  signatures, reasons and JSON schemas exactly).
- `scripts/plugin-package.mjs`: add `replacePlugin`, `removePlugin`, `restorePlugin` exports (R1 2.8 + R2 D9).
  Existing functions and their behavior stay unchanged; `tests/plugin-install.test.mjs` must still pass unmodified.
- `.github/workflows/workflow-tools.yml`: after the existing plugin step, a step running `npm run release:pack`
  and printing `Kordrun release: version=<v> release_hash=<64hex> plugin_source_hash=<64hex> tarball_sha256=<64hex>`
  on both jobs (Linux and Windows). Do not change job names (they are required checks).
- `tools/workflow/validate.mjs` and `.gitignore` only if needed (A4; report why).

## Not yours
`tools/workflow/collector.mjs`, `machine-local.mjs`, `tools/cli/state.mjs|lifecycle.mjs|main.mjs`, `bin/` (I2,
working in parallel); any `tests/*` file (test writer); docs (later wave). Coordinate through the settled
interfaces in R2 section 2; if you must change one, stop and report it instead of changing it.

## Notes
- `release_hash` uses the step 6 `canonicalDigest` (scripts/plugin-package.mjs) over the LF/no-BOM source map;
  package version `<base>.r<hash12>`; plugin built in the stage after the version is set (buildPlugin with
  `root: stage`), stored as `claude-plugin/` (A6 fallback `claude-plugin.bundle.json` pre-approved if npm drops
  files; then report it).
- `checkCompatibility` is pure. `tar.mjs` uses node:zlib and a minimal ustar/pax reader; no dependencies.
- `stageRelease` writes into `<home>/releases/<v>/` through `.staging-<uuid>` and a rename, `release.json` last,
  verifies an existing copy (idempotent).
- Renames on Windows: reuse the EPERM/EACCES/EBUSY retry in plugin-package.mjs.
- Safety: never touch real defaults (`~/.claude`, `%LOCALAPPDATA%\Kordrun|Dayflow`, the real npm prefix/cache);
  use temp directories for any manual run; no registry access, no publish.

## Verification you run
Only targeted runs: `node --test tests/plugin-install.test.mjs tests/package.test.mjs` and, on Windows, one
`npm run release:pack` with the output inspected (`npm pack --dry-run --json` equality). Do not run
`npm run check` (the full suite runs later by one runner; the new test files may not exist yet).

## Report
Files changed, interface deviations (should be none), the exact release-pack JSON line from your run, A4/A6
outcomes, limitations, and what you did not verify.
