<!-- Coordinator note: the test-writer's final report for the repair round 1 run, as returned; harness "&lt;" escapes restored. -->

All the repair round 1 tests pass on Windows (Node v26.13.1). They cover the linked-ancestor, NUL, hostile-name, token/telemetry and staged re-verify cases. I found no implementation defect and did not edit the script. `CLAUDE_CONFIG_DIR` was unset for both runs.

| Command | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs tests/ci-inventory.test.mjs` | 100 | 99 | 0 | 1 |
| `npm run test:package` | 1 | 1 | 0 | 0 |

**Skip:** the m6 `unexpected` test skips on win32 because permission bits do not block reads there. The `unexpected: EACCES open` form is therefore untested; it needs a Linux or WSL run as non-root. The linked-ancestor tests did run: junctions can be created on this host.

**Edits** (all in `tests/plugin-install.test.mjs`; no assertion was weakened):
- **S-05:**
  - The non-directory ancestor cases now assert `not-managed` (`skills` as a file, the Claude directory as a file, a file above it), both through the API and the CLI.
  - The non-directory build output now asserts `artifact-invalid`, replacing the previous any-reason check.
- **Message wording:** the installed/candidate version regexes for the edited, extra, missing and forged-identity refusals are now case-insensitive. The implementation writes "Installed <v>, candidate <v>." with a capital I. The `different-version` assertion needed no change.
- **Staged re-verify through `beforeCopy`:** three new tests.
  - **Edited file:** a file edited after the first check gives `content-changed` naming `agents/planner.md` and the leftover `.kordrun-install-<uuid>` folder. The folder stays in place, `skills/kordrun` is absent, the message has no absolute path, and the foreign `settings.json` is unchanged. A later install of an intact artifact reports that leftover and succeeds.
  - **Swapped artifact:** replacing the whole artifact with another valid version gives `identity-mismatch` ("changed while it was copied"), with nothing installed and the staging folder left in place.
  - **Seam guard:** a non-function `beforeCopy` is refused as `usage` before the home is created, and a no-op function installs normally.
- **Stale comment:** I replaced the "staged re-verify not covered" note at the end of the file with a note that atomicity is not tested, because the OS rename cannot be interrupted deterministically.

The other two files needed no changes beyond the earlier ones, and I did not touch the script.

Files:
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs`
