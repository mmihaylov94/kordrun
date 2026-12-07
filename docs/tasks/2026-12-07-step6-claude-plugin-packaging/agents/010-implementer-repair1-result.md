<!-- Coordinator note: the implementer's final report for repair round 1, as returned; harness "&lt;" escapes restored. -->

I made all the requested repair round 1 fixes in `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs` and nothing else. The CLI smoke passed for every changed behavior. As instructed, I did not run the test suites. The `source_hash` did not change (`d2f83c14b7b2…`, against the current working tree).

**Changes**
- **M-1, links above the target:** links above `skills/kordrun` are now followed instead of refused.
  - The old check that walked up to the drive root is gone. The Claude directory and `skills` are now followed through links or junctions, and missing ones are created.
  - If one of them is not a folder (or is a link to a missing folder), the install is refused as `not-managed`. The message names "The Claude configuration directory" or "skills in the Claude configuration directory", never an absolute path, and includes the candidate version and the "Upgrade and recovery" pointer.
  - `skills/kordrun` itself is still checked with `lstat`, so a link or junction there is still refused as `link-target`.
  - Build follows links to the output folder and refuses a non-folder as `artifact-invalid`. The digest-named destination is still checked with `lstat` (a link there fails verification).
  - The reason for a non-folder above the target was not specified, so `not-managed` (install) and `artifact-invalid` (build) are my choices.
- **m1, NUL:** build refuses NUL in a source as `artifact-invalid`. Verify refuses it in a stored file as `identity-mismatch`, and in `kordrun-install.json` as `metadata-invalid`. Build and verify now share one text-form check.
- **m2, BOM:** the raw U+FEFF characters are gone. The code compares character codes with `0xfeff` instead, because my editing tool had turned the `'\uFEFF'` escape into the raw character. The file is now pure ASCII (0 non-ASCII bytes).
- **m3, messages:** every refusal of an existing target now ends with ` Installed <v>, candidate <v>. Nothing changed. See docs/USER_WORKFLOWS.md "Upgrade and recovery".` When the installed version is unknown (link, non-folder, no or corrupt `kordrun-install.json`), it says ` Candidate <v>.` instead. The `different-version` text is unchanged.
- **m4, `safeName`:** it also rejects a leading `/`, a drive prefix and any `..` segment.
- **m5, denylist:** added `*.local.json`, `*token*` and `*telemetry*`, case-insensitive.
- **m9a, Windows rename:** both renames (build and install) now retry on win32 for EPERM, EACCES or EBUSY, up to 10 attempts with a synchronous wait of 100 ms × attempt, then throw the original error. This retry was not exercised in the smoke.

**Test seam (m6):** `installPlugin(artifact, configHome, { configHomeSource, beforeCopy })`.
- `beforeCopy({ artifact })` is optional. It runs after the candidate is verified and the target is found absent, just before the staged copy is made.
- The command line never passes it. Without it, behavior is unchanged; a non-function value is refused as `usage`.
- A test can use it to change the artifact at that moment and reach the staged re-verify path deterministically.
- The staged-copy refusal message now names the leftover `.kordrun-install-<uuid>` folder.

**Smoke** (temp folder under the system temp folder, `CLAUDE_CONFIG_DIR` unset; links are junctions)

| Case | Result |
| --- | --- |
| Install into a junction-linked Claude directory | `unchanged:false`; the repeat gave `unchanged:true` |
| Junction-linked `skills` | installed into the real folder |
| Junction at `skills/kordrun` | `link-target … Candidate 0.2.0-dev.0.d2f83c14b7b2. Nothing changed. See …`; the junction's target stayed empty |
| `skills` is a file, Claude directory is a file, or a path below a file | `not-managed: … is not a folder (or a link to a missing folder). Candidate …` |
| Edited install | `content-changed: … agents/planner.md. Installed 0.2.0-dev.0.d2f83c14b7b2, candidate 0.2.0-dev.0.d2f83c14b7b2. Nothing changed. See …`; folder byte-identical |
| Foreign folder | `not-managed … Candidate …` |
| NUL with its hash patched, verify | `identity-mismatch … no NUL: agents/planner.md` |
| NUL in a source, build | `artifact-invalid: Source agents/planner.md contains a NUL character.` |
| Listed names `/etc/passwd`, `../escape.md`, `docs/../x.md`, `C:/x.md` | `missing-files: … <invalid>, <invalid>, <invalid>, <invalid>.` |
| Build with `docs/token.json`, `docs/config.local.json`, `docs/telemetry.json` or `agents/Auth-Token.md` | each refused as `unlisted-source` |
| `beforeCopy` edits one file | `content-changed: The staged copy … agents/planner.md. The staging folder .kordrun-install-<uuid> … was left in place …`; `skills` stayed empty |
| `beforeCopy` swaps in a whole different valid artifact | `identity-mismatch: The artifact changed while it was copied. …` |
| Build into a junction-linked output folder | succeeded |
| Build output path is a file | `artifact-invalid: The build output folder is not a folder …` |

I removed the temp folder after unlinking its 4 junctions.

**Limitations**
- Only tested on Windows with junctions. Linux symlinks (stow-style `~/.claude`, `/home` linked to `var/home`) were not exercised.
- Existing tests or the test-writer's new tests may assert the old wording, for example "Nothing changed." placed straight after the detail, or `link-target` for a linked Claude directory. Those need the test-writer's update.
- m9b stays as documented: a concurrent install racing an empty folder can still end as `unexpected: ENOTEMPTY rename`, with no content lost.
