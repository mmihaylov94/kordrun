# Implementer brief: plugin packaging gaps (step 6)

Task docs/tasks/2026-12-07-step6-claude-plugin-packaging, plan = agents/001-planner-result.md + agents/003-planner-resume-result.md
(revision 2 delta; its section 3 "Settled interfaces" is binding) + decisions.md (critique dispositions). Repository root
c:\Users\mmiha\Programming\kordrun, branch feat/2026-12-07-step6-claude-plugin-packaging.

Owned files (edit nothing else): scripts/plugin-package.mjs, package.json, .github/workflows/workflow-tools.yml.
A test-writer is writing tests/plugin-install.test.mjs and editing tests/plugin.test.mjs and tests/package.test.mjs in
parallel against the same settled interface; do not touch them.

Implement gaps G1-G7 (draft) with the revision 2 corrections:
- Canonical digest exactly as section 3 (code-point order; plugin.json canonical at base version; LF/BOM normalization),
  `canonicalDigest(map)` exported; kordrun-install.json schema_version 2; schema 1 recognized only to refuse as
  different-version.
- verifyPlugin: allowlist and denylist re-checked (AC-02), file map exact, per-file sha256, all stored files UTF-8/LF/no
  BOM, manifest version = meta.version, suffix = source_hash[0:12], recomputed digest = source_hash (identity-mismatch
  otherwise); returns metadata + {file_count, install_record_sha256 (sha256 of the kordrun-install.json bytes)}.
- installPlugin(artifactDir, configHome, {configHomeSource}): verify candidate first; lstat the target (dangling link or
  junction -> link-target, no staging left behind); existing target verified and compared (unchanged only per AC-08);
  every refusal leaves the existing folder byte-identical; leftover `.kordrun-install-<uuid>` folders reported in
  `leftover_staging` and a stderr warning, never deleted; staging still atomic rename.
- CLI verbs build | verify <dir> | install [--artifact <dir>] [--config-home <abs>]; stdout one JSON line per section 3;
  errors `kordrun-plugin: <reason>: <sentence>` on stderr, exit 1, Error.reason set, relative paths only, sanitized
  echoes. config_home_source flag | CLAUDE_CONFIG_DIR | default; relative or empty home -> config-home-relative.
- The `different-version` message points to docs/USER_WORKFLOWS.md "Upgrade and recovery" (docs pass 2 adds that section).
- Build refuses unlisted sources with `unlisted-source`; symlink messages are context-specific.
- package.json: add "plugin:verify": "node scripts/plugin-package.mjs verify"; append tests/plugin-install.test.mjs to the
  test script (keep order otherwise); keep private: true and everything else.
- workflow-tools.yml: one step after `npm run check`, named "Build and verify the Claude plugin artifact", that builds,
  runs verify on the destination, fails on error and prints exactly
  `Kordrun plugin artifact: version=<version> source_hash=<64hex>`. Job name and matrix labels unchanged; keep the
  existing shell: bash default.
- Keep the module dependency-free (node: builtins only) and runnable when copied alone into a folder without plugin/
  (verify and install --artifact must not need the source tree).

Verification: run `node --test tests/plugin.test.mjs tests/package.test.mjs` once at the end and a CLI smoke (build,
verify, install --artifact into a temp --config-home under os.tmpdir(), repeat for unchanged, a different-version
refusal), with CLAUDE_CONFIG_DIR unset. Do not run npm run check. Report: changed files, the interface as implemented
(any deviation from section 3 with reason), the smoke outputs (paths may be shortened), test results, limitations.
