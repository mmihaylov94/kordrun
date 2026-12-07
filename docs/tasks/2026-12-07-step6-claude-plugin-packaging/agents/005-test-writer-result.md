<!-- Coordinator note: the test-writer's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" in transit; those escapes are restored. -->

I wrote the three test files, but nothing has been run against the new implementation. I only ran `node --check` on all three files. I also ran the AC-03 scanner on its own against the 18 real runtime modules and the synthetic samples, and it gave no false findings.

Files changed:
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`: new, covers AC-01 to AC-10.
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`: small edits only.
  - It now deletes `CLAUDE_CONFIG_DIR` at load.
  - The old `/unowned/` and bare-throw assertions check `error.reason` and the `skills/kordrun` text instead.
  - It adds checks on the new return fields (`source_hash`, `file_count`, `config_home_source`, `leftover_staging`, schema 2) and on `runtime_artifact.version`.
  - The "extra file" case now writes `docs/extra.md`, so it is allowlisted and the reason stays `unowned-files`.
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`: the packed copy's `build` output must have a 64-hex `source_hash`, `digest` equal to `source_hash`, and `file_count`. Its `source_hash` and `file_count` must equal an in-process build of the source tree. `verify <destination>` from the packed copy must succeed. `install --artifact --config-home` must work twice (`unchanged` false, then true). The required-files list now includes `tests/plugin-install.test.mjs`.

All files avoid the real Claude, services, credentials and registry. Temp folders use guarded cleanup. The new file deletes `CLAUDE_CONFIG_DIR` and every `KORDRUN_*`/`DAYFLOW_*` variable at load, and every child gets an explicit minimal env.

## AC-to-test map
- **AC-01:**
  - A closed 41-name list is compared with the artifact and with `plugin/`.
  - Record keys, schema 2, hashes, LF-only and no-BOM content, and canonical `plugin.json` are checked.
  - The version is `<base>.<digest12>`.
  - The generated `package.json` has `private: true`.
- **AC-02:**
  - The artifact has no dot segments except `.claude-plugin`, and no denylisted names, state files or `.tgz`/`kordrun.config.json`.
  - It has no token-shaped secrets and no absolute home paths, including the host's own paths.
  - Build refuses 17 unlisted names with `unlisted-source`, names the file and writes nothing.
  - Build also refuses a symlink and non-UTF-8 source.
- **AC-03:**
  - A scanner test covers multi-line, side-effect, `export from`, `import()` literal and non-literal, `new URL(..., import.meta.url)`, the `dirname(fileURLToPath())` form and `require`.
  - A scan of the real artifact asserts it is not vacuous. The only non-literal URL is `config-loader`'s `readAssetJson`, justified by its literal call sites.
  - An artifact built from a temp source copy is installed. The copy and the build folder are deleted. The installed runtime then runs prepare, start, bind, hook, record, resume and report in a different repo, and the installed bytes are verified afterwards.
- **AC-04:**
  - Repeat builds are identical.
  - CRLF, BOM, both together and a reformatted `plugin.json` give identical artifact bytes.
  - An independent digest oracle matches `source_hash`.
  - `canonicalDigest` is tested for code-point order, Map insertion order and the exact formula.
- **AC-05:**
  - The `verify` CLI and API output shapes are checked, including `install_record_sha256`.
  - A matrix of 17 refusals covers edited, missing, unowned, absent record, corrupt record, the M1 forgery, manifest/suffix mismatch, listed off-allowlist files, and stored CRLF/BOM.
  - Links, an empty folder, a missing folder and usage errors are also checked, with no raw errors or absolute paths.
- **AC-06:**
  - `install --artifact` works from a lone copy of the script in an empty folder, and nothing is created next to it.
  - A tampered or forged artifact is refused before the home is created.
  - `install` without `--artifact` builds from the checkout of the running script.
- **AC-07:**
  - Precedence is flag, then env, then default. The default is tested only in a child with HOME/USERPROFILE redirected.
  - Seven relative or empty variants are refused with nothing created.
  - Unrelated files are untouched.
- **AC-08:**
  - A repeat install reports `unchanged` with a tree hash and mtimes unchanged. The tree is aged to 2001 first so any write shows.
  - An installed copy edited together with its record is refused with `identity-mismatch`.
- **AC-09:**
  - Nine install refusal cases each check the reason, `skills/kordrun`, the `USER_WORKFLOWS.md` pointer, no absolute path, a byte-identical home and no staging left. The CLI stderr shape is checked too.
  - The cases are edited, extra, missing, foreign, corrupt, different version, legacy schema 1, a live link and a dangling link.
  - Link cases skip with a stated reason when the platform cannot create them.
  - The `installed X, candidate Y; nothing changed` text is checked.
  - A legacy install is never `unchanged`.
  - Sanitizers are checked: `<invalid>`, a limit of 5 names then `(+2 more)`, and unsafe or over-long names not echoed.
- **AC-10:**
  - A leftover `.kordrun-install-<uuid>` is reported in `leftover_staging` and on stderr with the exact warning text. It is never deleted, and a non-uuid decoy is not listed.
  - A leftover `.staging-*` in the build output folder is ignored.

## Interface ambiguities and how I resolved them
- **`file_count`:** the settled text did not say whether it includes `kordrun-install.json`. I first assumed 41 and then adopted the implementer's 42 (`FILE_COUNT = EXPECTED_FILES.length + 1`, files map plus the record), after reading the implementer's code.
- **Reasons the plan leaves open:** these cases accept a small set of typed reasons rather than one.
  - Manifest or suffix mismatch: `metadata-invalid` or `identity-mismatch`. The implementation uses `identity-mismatch`.
  - Stored CRLF or BOM with a patched hash: `artifact-invalid` or `identity-mismatch`.
  - A listed off-allowlist file: `unlisted-source` or `artifact-invalid`.
  - A link inside an artifact: `link-target`, `artifact-invalid` or `unowned-files`.
  - A linked artifact folder: `link-target` or `artifact-invalid`.
  - A root-level unsafe-name extra file: `unowned-files` or `unlisted-source`.
  - Please settle these in the plan and tighten the sets.
- **Secret content scan:** it runs in the test over the built artifact only, because no build-time reason is defined for secret content. I used token-shaped patterns, not literal substrings. The shipped `config-json.mjs` contains `github_pat_` and `PRIVATE KEY` as regex source text, so literal substrings would false-positive.
- **Recovery pointer:** I read "points to the documented recovery" as requiring `USER_WORKFLOWS.md` in every install-target refusal. The settled text only states it for `different-version`.
- **Hostile legacy version:** a hostile version in a legacy schema 1 record must still give `different-version` with `<invalid>`.
- **Digest ordering:** the plan says "code-point order (a < b)", which is UTF-16 code-unit order in JS. My test names are ASCII, so the two agree.

I read `scripts/plugin-package.mjs` after writing the tests, to reconcile the points above. I did not edit it, `package.json` or the workflow.
