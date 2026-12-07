<!-- Coordinator note: the implementer's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" in transit; those escapes are restored. -->

I implemented gaps G1–G7 with the revision 2 corrections in my three owned files. The existing plugin tests and the package test pass, and a CLI smoke of every refusal case worked as specified. I did not run `npm run check` or `tests/plugin-install.test.mjs`; the test-writer's file appeared while I worked.

**Changed files**
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`: rewritten. It uses only `node:` modules. `verify` and `install --artifact` worked from a copy of the script alone in an empty folder.
- `c:\Users\mmiha\Programming\kordrun\package.json`: added `"plugin:verify": "node scripts/plugin-package.mjs verify"` and appended `tests/plugin-install.test.mjs` to the end of the `test` script. Nothing else changed; `private: true` stays.
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`: one new step after `npm run check`, named "Build and verify the Claude plugin artifact". It runs `build`, then `verify` on the destination. It fails if either command fails or if the two disagree on version or `source_hash`, and otherwise prints `Kordrun plugin artifact: version=<v> source_hash=<64hex>`. The job name, matrix labels and bash default are unchanged.

**Interface as implemented** (section 3, plus these choices)
- **Digest:** the canonical digest, plugin.json at base version, `kordrun-install.json` schema 2, the exports, the three commands, the output fields, the error line format, the echo filters and the `different-version` and leftover-warning texts all follow section 3. `canonicalDigest(map)` takes a Map or a plain object of name to text and does no normalization itself.
- **`file_count`:** counts every file in the artifact folder, including `kordrun-install.json`. The current build gives 42 (41 listed in `files` plus the record). Section 3 does not settle this, so the test-writer may have assumed 41.
- **`Error.message`:** set to `<reason>: <sentence>`. The error also carries `.reason` and `.sentence`. Stderr prints `kordrun-plugin: <reason>: <sentence>`.
- **Which reason each problem gets** (my choices where section 3 is silent):
  - links or special files inside an artifact or install: `unowned-files`
  - listed files outside the allowlist or on the denylist, missing required runtime or asset files, a missing or linked artifact folder, files over 2 MiB, and build sources that are not valid UTF-8 or are missing: `artifact-invalid`
  - a stored file that is not UTF-8, has a BOM or has CRLF line endings (its hash matches): `identity-mismatch`
  - a non-canonical plugin.json: `identity-mismatch`
  - a `kordrun-install.json` with extra fields or a `schema_version` other than 1 or 2: `metadata-invalid`
  - an `owner` other than `kordrun`: `not-managed`
- **Order of checks in `verify`:** missing files, then unowned files, then allowlist and required files, then hashes, then text form, then manifest, version and suffix, then the recomputed digest. Missing and unowned come before the allowlist so that an unlisted `extra.md` reports `unowned-files`, which the existing test expects.
- **Install against an existing folder:** it reads `kordrun-install.json` first. A legacy schema 1 record, or a `source_hash` that differs from the candidate, is refused as `different-version` before the full check. A matching `source_hash` gets the full check, and `unchanged` needs equal file maps. Every refusal of an existing folder ends with "Nothing changed. See docs/USER_WORKFLOWS.md "Upgrade and recovery"."
- **Deviation from the closed reason list:** an unforeseen system error prints `kordrun-plugin: unexpected: <code> <syscall>; ...` with no path. This avoids leaking the absolute paths that raw system errors contain.
- **Build safety check:** build refuses a source that still has a BOM or CRLF after normalization. This only happens with a double BOM or `\r\r\n`.
- **Leftover warning:** printed by `main`; `installPlugin` only returns `leftover_staging`.
- **Install output:** `target` is the folder's real path.

**Smoke outputs** (CLAUDE_CONFIG_DIR unset, temp folders under the system temp folder, paths shortened)
- `build` (run twice): `version 0.2.0-dev.0.d2f83c14b7b2`, `source_hash d2f83c14…bfbd86`, `file_count 42`. Both runs were identical. This includes the in-progress `plugin/README.md` edit from docs pass 1, so the digest will change.
- `verify`, from the checkout and from the lone copy: `install_record_sha256 333c1e68…ad85`.
- `install --artifact <copy> --config-home <T>/claude-home` gave `unchanged:false, config_home_source:"flag", leftover_staging:[]`. The repeat gave `unchanged:true`, and the tree hash and modification times were unchanged.
- The `CLAUDE_CONFIG_DIR` source and the default source (child process with HOME and USERPROFILE redirected) both worked.
- A relative `--config-home` and an empty `CLAUDE_CONFIG_DIR` were both refused with `config-home-relative`.
- A different version gave `different-version: skills/kordrun: installed 0.2.0-dev.0.d2f83c14b7b2, candidate 0.2.0-dev.0.b6f32ef58896; nothing changed. See docs/USER_WORKFLOWS.md "Upgrade and recovery".`
- A legacy schema 1 install gave `different-version` with `installed 0.2.0-dev.0.2c26b796b737`.
- Each damaged existing install was refused, and the folder stayed byte-identical in every case:

| Case | Reason |
| --- | --- |
| Edited file | `content-changed` |
| Extra file | `unowned-files` |
| Missing file | `missing-files` |
| Edited file with its hash patched in `kordrun-install.json` | `identity-mismatch` |
| Corrupt `kordrun-install.json` | `metadata-invalid` |
| No `kordrun-install.json` | `not-managed` |
| Forged version | `identity-mismatch` |
| `settings.local.json` added and listed | `artifact-invalid` |
| Dangling junction at `skills/kordrun` | `link-target`, no staging folder left behind |

- A leftover `.kordrun-install-<uuid>` folder was reported in the output and in the stderr warning, with exit 0, and was not deleted.
- Build refused `skills/.x.json`, `docs/credentials.json`, `docs/settings.local.json`, `agents/my-secret.md` and `extra.txt` with `unlisted-source`.
- A CRLF+BOM source gave the same digest, and reordering the Map entries gave the same digest.
- Running the CI step body locally in bash printed the expected line.

**Tests**
- `node --test tests/plugin.test.mjs tests/package.test.mjs`: 13 of 14 passed. The one failure is the package test's guard, which only allows it to run through npm. `npm run test:package` then passed (1 of 1).

**Limitations and notes**
- My first smoke attempt mangled the temp path in the shell and created a stray untracked folder in the repository root. I checked it contained only files from that run and no links, removed only that folder, and confirmed `git status` was back to the expected changes.
- I removed my temp folders. `dist/claude-plugin/<digest>` folders exist from the builds; `dist/` is ignored by git.
- The CI step has not run on hosted runners.
- I tested only on Windows (Node v26.13.1, newer than the CI's Node 22). The junction case was the only link case I exercised.
