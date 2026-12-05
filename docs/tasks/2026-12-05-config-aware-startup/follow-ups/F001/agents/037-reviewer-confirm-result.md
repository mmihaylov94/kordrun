Both my code gate and my docs check are closed. The PowerShell `rmdir` finding is fixed. The five docs make no "always removed" claim, offer no prune fallback, and describe the exact-path exception accurately. One wording point in three of the docs is worth fixing, but it does not block. I ran nothing.

**Code (`<repository root>/tools/workflow/project-context.mjs`)**
- **Finding closed (lines 271-276):** on Windows the recovery step now prints `cmd /c rmdir "<w>"` (273). Line 276 adds a warning against `Remove-Item`, `rmdir -Recurse` and `rmdir /s`. The POSIX line is still `rm "<w>"   (no -r)`, and the order of steps is unchanged (274, then 277, then 278-279).
- **Nothing else changed in production code:**
  - Comparing the snapshots in `evidence/006-content.json` and `009-content.json`, the only production file whose hash changed is `project-context.mjs`. The other differences are `tests/runtime-fixtures.mjs` (D033) and the five docs.
  - Within the file, lines 186-270 match my D034 read word for word. The file grew by exactly 3 lines: one comment line, the `windows` constant, and the warning line.
  - I have no git tool, so I could not compare lines 1-185 byte for byte. I am relying on the hash list and the unchanged line positions.
- **The link test still fits the new text:**
  - `tests/config-runtime.test.mjs:1610` looks for `rmdir "<w>"`, which `cmd /c rmdir "<w>"` still contains.
  - The `/s` check at 1614-1616 only looks at lines that contain `<w>`, and the warning line does not.
  - The `git worktree remove` step (277) still comes after the link step.
- **Test results:** `evidence/008-run-preload-fix.log` shows the 13 F001 tests passing (13/13) and the full run at 99 passed, 0 failed. That run predates D036, though. Since D036 only `node --check` and `npm run validate` have run, so your final checks are the first test run against the new text.
- **Note, no action needed:** in Git Bash, `cmd /c` gets its `/c` rewritten into a path. The command then fails without deleting anything, so this is a usability issue only.

**Docs**
- **No "always removed" claim** in any of the five files.
- **No prune fallback:** `git worktree prune` appears only in negations (`plugin/docs/WORKFLOW.md:71`, `WORKFLOW_CONFIG_CONTRACT.md:314`, `USER_WORKFLOWS.md:100`, `CONFIG_LOADER.md:117`).
- **Exact-path exception:**
  - `WORKFLOW_CONFIG_CONTRACT.md:314` states it exactly: paths are scrubbed everywhere except the cleanup-error output, which never reaches task records or evidence.
  - `WORKFLOW.md:71-74` ("with one exception", then "prints the exact paths") is correct.
  - `USER_WORKFLOWS.md:101` and `CONFIG_LOADER.md:117` are consistent with it.
- **Other statements match the code:** stopping before the switch with no files or records, "cannot be checked", the link-first recovery, and the hook refusal. The limitation lines in `VALIDATION_CASES.md:351` and `CONFIG_LOADER.md:128` are accurate.
- **Wording point (minor, recommended, not blocking):**
  - `WORKFLOW.md:67-70`, `WORKFLOW_CONFIG_CONTRACT.md:314` and `CONFIG_LOADER.md:117` say "It is removed with `git worktree remove --force`; if that fails, … confirmed to be a real directory … (never through a link)".
  - That places the path check after the removal. In the code the check comes first (`project-context.mjs:215/219`). In the link case `git worktree remove` never runs and start fails (242).
  - Suggested wording: "Only while the path is still a real directory inside this run's temporary parent is it removed with `git worktree remove --force` …".
  - `USER_WORKFLOWS.md:99-100` already reads correctly.

The only thing left open is your final check run on this snapshot (a8506918).
