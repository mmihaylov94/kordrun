<!-- Coordinator note: the code reviewer's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" in transit; those escapes are restored. -->

I found no blockers, one major issue and several minor ones. The gate should not close yet: no check results have been sent, and I could not run anything myself. This toolset has no shell, so I ran no git diff, tests or hashing. I reviewed the working-tree files directly against main d7cb89e as described in the task audit. I could not confirm that the files match S1 fingerprint `0c2e633d…`.

## Blockers
None found.

## Major

**M-1. Install and build refuse when any folder above the target, all the way to the drive root, is a link or junction.**
- **Evidence:** `scripts/plugin-package.mjs:109-116`. `ensureDirectory` goes up to the filesystem root and refuses with `link-target` if any existing folder on the way is a link, junction or file. It runs for the Claude directory and `skills` during install (`:281-282`) and for the build output folder (`:168`).
- **Effect:**
  - A `~/.claude` symlinked into a dotfiles repository (for example with GNU stow) cannot be the default install target.
  - On Fedora Atomic/Silverblue (`/home` → `var/home`), both `build` and `install` fail.
  - A Windows user profile moved with a junction fails the same way.
  - The message names no folder and gives no recovery pointer.
- **Why it matters:** The plan only requires refusing a link at `skills/kordrun` (AC-09, m5). The request asks for "the default and an explicit Claude configuration directory". Following the user's own links above the target cannot overwrite anything, because writes use `wx`, a fresh staging folder and a rename onto a missing target. No test covers this, so the CI hosts (real `/tmp`, `D:\a`) will not catch it.
- **I could not view main**, so I can't say whether this is a regression.
- **Fix:**
  - Check for links only in the parts Kordrun owns: `skills/kordrun`, plus `skills` if you want to keep that. For the build, check only `dist` and `dist/claude-plugin` under the root.
  - Resolve the existing part of the Claude directory with `realpathSync` instead of refusing it.
  - Add tests: a linked Claude directory installs; a linked `skills` follows whatever is decided; a linked target is still refused.
  - If the restriction is kept on purpose, document it in USER_WORKFLOWS and the README and add the tests. Then this drops to minor.

## Minor

1. **The digest encoding is ambiguous when a text contains U+0000.** It hashes `name\0text\0` with no length prefix (`:68`). Neither `storedText` (`:73-77`) nor `sourceText` (`:102-106`) rejects NUL. A file could absorb the next entry, and a different file set would then share a `source_hash`. **Fix:** refuse NUL in both functions. This does not change today's digest.
2. **Invisible BOM characters in the source.** Lines `:76`, `:104` and `:105` contain a raw U+FEFF inside string literals. **Fix:** write `'\uFEFF'`.
3. **AC-09 wording gaps.**
   - Refusals of an existing target other than `different-version` (edited, extra, missing, identity) don't echo the installed and candidate versions, even though both are known once the `source_hash` matches (`:296-297`).
   - The `link-target` messages for the Claude directory and `skills` (`:115`, `:281-282`) don't name the folder or point to "Upgrade and recovery".
4. **`safeName` lets metadata-supplied absolute POSIX paths and `..` through** (`:52`). They are echoed in `missing-files` (`:232`). **Fix:** reject a leading `/` and any `..` segment.
5. **Denylist gaps (defence in depth).** `docs/*.json` accepts names like `token.json`, `auth.json`, `config.local.json` and `telemetry.json` (`:27-28`). **Fix:** consider adding `*token*`, `*.local.json` and telemetry-like names.
6. **Some safety paths have no test,** so nothing fails if they break:
   - the re-verify of the staged copy (`:308-309`, the `STAGING` context)
   - the `unexpected` error form (`:349-354`); a Linux-only test with a `chmod 000` file, skipped on win32 and for root, would cover it
   - the `ensureDirectory` refusals
   - atomicity, i.e. that the target is never half-written
7. **A weak assertion.** The non-UTF-8 build case uses a bare `assert.throws` (`tests/plugin-install.test.mjs:364-366`). **Fix:** assert `artifact-invalid` and that no absolute path appears.
8. **A stale fixture comment.** `tests/ci-inventory.test.mjs:20` still says its workflow text is "Copied verbatim" from `workflow-tools.yml`, which now has the new step. No test fails. **Fix:** update the comment, for example "as of d7cb89e".
9. **Two rename edge cases** (`:176`, `:310`):
   - A Windows `rename` can fail with EPERM while antivirus scans the new files, and there is no retry; the result is `unexpected: EPERM rename` with the staging folder left behind. **Fix (optional):** retry a few times on win32.
   - Between the target check (`:287`) and the rename (`:310`), Linux would replace an empty folder created in that window. A second concurrent install fails as `unexpected: ENOTEMPTY rename`. No content can be lost.
10. **Docs.** `verify` proves the artifact is consistent with itself, not where it came from: a full forgery that also recomputes `source_hash` passes, as expected. The docs should tell users to compare `source_hash` with a trusted value, such as the CI log.

## Verification still needed (coordinator)
- The actual `npm run check` results on Windows and WSL, and the hosted Linux and Windows results. The test files have only been run on Windows with Node 26. Every Node API they use exists in Node 22.
- The hosted job duration. The new file adds about 40 builds and many child processes, and both jobs have `timeout-minutes: 15`.
- After the live sessions, run `verify` and a repeat `install --artifact` on `<T>/claude-home/skills/kordrun`. This shows Claude Code wrote nothing into the plugin folder; otherwise a real identical reinstall would be refused as `unowned-files`.
- S-03: docs/USER_WORKFLOWS.md does not have an "Upgrade and recovery" heading yet (install text is only at lines 16-21), but every refusal points to it.

## What I verified by reading
- **Interface:** the build, verify and install outputs, the 12 reasons plus `unexpected` (S-04), the stderr line format, the sanitizers, and the exact `different-version` and leftover-warning texts match plan section 3.
- **Digest:** the build covers `plugin.json` written canonically at its base version, with key order kept. `verify` strips the version suffix, re-serializes and recomputes. `unchanged` requires the recomputed digest, an equal `source_hash` and equal file maps. Schema 1 is never `unchanged`.
- **Safety:** the installer imports no delete call. Writes use `wx` into a fresh staging folder, which is re-verified and then renamed. Links are detected with `lstat` (junctions report as links). The installation record is read before any walk. Listed names can't escape the folder: they must be present and on the allowlist.
- **Messages:** no message contains a host path. Unexpected system errors print only their code and operation.
- **Tests:**
  - Files outside the system temp folder are removed only through guarded cleanup.
  - Tests delete `CLAUDE_CONFIG_DIR` and the `KORDRUN_`/`DAYFLOW_` variables. Child processes get a minimal environment with `HOME` and `USERPROFILE` redirected.
  - No test can reach the real `~/.claude`.
  - These would fail if the property broke: the forgery cases (`:563-564`, `:774-787`), AC-08 (mtimes aged to 2001), the byte-identical home snapshots in AC-09 and the leftover-folder checks in AC-10.
- **CI step** (`workflow-tools.yml:61-75`): it uses `set -euo pipefail`, has no `continue-on-error`, and leaves the job name and matrix labels unchanged, so it cannot rename or hide the required checks. It prints the exact identity line.
- **Package:** `package.json` keeps `private: true` and adds no lifecycle scripts. The `files` list is unchanged.

Files reviewed:
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs
- c:\Users\mmiha\Programming\kordrun\package.json
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml
- c:\Users\mmiha\Programming\kordrun\plugin\README.md
- c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs (stale comment only)
