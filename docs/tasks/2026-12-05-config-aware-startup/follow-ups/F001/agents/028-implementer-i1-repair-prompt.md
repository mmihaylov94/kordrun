# D028 — implementer I1 (resume of W-impl-i1) — F001 repair round 1

Review: follow-ups/F001/agents/026-reviewer-f001-result.md. Dispositions: decisions.md D-08 (all accepted).
Baseline: GREEN on fingerprint dfe78120… (follow-ups/F001/evidence/004-green.log, 005-content.json). You own
tools/workflow/project-context.mjs only. The test writer is adding tests in parallel in the test files; do not
edit them.

Fix, keeping all other behaviour unchanged:

1. **F1 (major).** Before `git worktree remove --force` (`cleanUpValidation`), if `<parent>/w` exists, require
   both:
   - `lstat` shows a real directory, not a symbolic link or junction;
   - its real path is inside `parent`, using the same key comparison as elsewhere.

   If either fails, skip **both** destructive worktree steps (the git remove and the fallback directory/entry
   removal) and add a leftover such as "temporary worktree path is not our directory (link or moved); not
   removed". The parent may still be removed: `rmSync` unlinks a top-level link without following it. Confirm
   this for junctions on Windows by reading Node's behaviour; if in doubt, do not recurse into a link.
2. **Minor 1.** Immediately before `rmSync(admin.entry)`, re-read `<entry>/gitdir` and delete only if it
   still resolves to our `.git`.
3. **Minor 2.** If the ownership check throws, report it as a leftover only when the fallback was needed
   (`!removed`) or a final check finds something remaining. A clean `git worktree remove --force` followed by
   clean final checks must not fail start.
4. **Minor 3.** `ownedAdminEntry` returns an entry only when ownership is proven. Otherwise it returns
   `entry: null`, and the final check reports only a registration that is still listed. The recovery text
   must never name an unproven entry; keep the generic `<common git dir>/worktrees/<entry whose gitdir file
   points to …>` line.

Do not run test suites: the test writer is the only runner after both of you finish. You may run
`node --check tools/workflow/project-context.mjs` and `npm run validate`. Report the diff summary, how each
finding is addressed, and any limitations, compactly and with local paths replaced by placeholders.
