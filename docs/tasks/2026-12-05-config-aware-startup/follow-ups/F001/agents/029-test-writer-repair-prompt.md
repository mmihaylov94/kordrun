# D029 — test writer (resume of W-tests) — F001 repair round 1 tests (write only, do not run yet)

Review: follow-ups/F001/agents/026-reviewer-f001-result.md (minor 4 and the F1 test). Dispositions:
decisions.md D-08. I1 is changing tools/workflow/project-context.mjs in parallel (D028 brief:
follow-ups/F001/agents/028-implementer-i1-repair-prompt.md, which states the intended behaviour). You own
tests/config-runtime.test.mjs and tests/runtime-fixtures.mjs.

**Write only. Do not run anything** while I1 is editing. After both of you report, I will resume you for one
run on the stable snapshot.

Add or tighten:

1. **Success outcome reported.** In the "validation succeeds, then removal fails" test, pass
   `originalFailure: /validated successfully/`.
2. **Link guard (F1).**
   - Setup: have a post-checkout hook in the linked validation worktree (or a deterministic preload hook,
     labelled simulated) replace `<parent>/w` with a symbolic link or junction to another registered worktree
     of the fixture repository. That other worktree should hold an uncommitted file.
   - Assert:
     - start fails before the switch, with no task files or records;
     - the other worktree's directory, its uncommitted file, its registration and its `.git/worktrees/<name>`
       entry are unchanged;
     - no `git worktree remove` targeting the link ran (check the preload log), or the other worktree survived
       regardless;
     - the output reports that the path was not our directory.
   - Skip with a clear reason on `EPERM` or where links cannot be created. Prefer a junction on Windows, since
     it needs no privilege.
   - If a real hook cannot replace its own working directory reliably, a preload hook that swaps the
     directory after `worktree add` returns is acceptable; label it simulated.
3. **Ownership found through the listing.** Remove or rewrite `<worktree>/.git` in the validation worktree
   (for example from the hook), so ownership must come from the listing and the `gitdir` match. Assert:
   - nothing outside our entry is deleted;
   - an unrelated entry is never named in the output as an administrative entry;
   - cleanup either succeeds fully or fails with only our paths named.
4. **No false failure (minor 2),** if it can be made deterministic with the preload. Make
   `git rev-parse --git-common-dir` fail during cleanup while `worktree remove --force` succeeds, then assert
   that start succeeds. Skip this item if it cannot be isolated without touching production code.

Keep the existing fault-injection conventions, with "simulated" in the names. Report the tests added, the
setup used, and what you expect each to show.
