My code gate stays open on one finding: a worktree-path guard is still missing. With that guard added (or the risk explicitly accepted in `decisions.md`), the code gate closes. I ran nothing; this is from reading `project-context.mjs` lines 75–238, the new tests, the fault preload and the RED evidence.

## Major

**F1. The worktree path isn't checked before `git worktree remove --force` runs.**
- `ownedAdminEntry` checks that our worktree's real path is inside our own `mkdtemp` parent (`project-context.mjs:170-171`). But the result only decides whether we own the administrative entry.
- `cleanUpValidation` then runs `git worktree remove --force <worktree>` unconditionally (`:201`).
- Git looks up the worktree to remove by real path (`find_worktree_by_path` uses `real_pathdup`). So if `<parent>/w` were replaced by a link or junction pointing at another registered worktree, git would force-remove that other worktree, including its uncommitted changes.
- Only a hook or another process deliberately replacing our temporary directory can trigger this, so it is unlikely. But it is exactly what Issue 1 asks for ("validate ownership and resolved paths before any destructive cleanup"), and the fix is about two lines.
- The fallback `rmSync(worktree)` at `:204` is safe either way: Node unlinks a top-level link instead of following it.
- **Fix:** before `:201`, if `<parent>/w` exists, require that `lstat` shows a real directory (not a link) and that its real path is inside `parent`. Otherwise skip both destructive worktree steps and report "ownership not proven" as a leftover. Add a test that links `w` and confirms the other worktree survives; skip it on `EPERM`.

## Minor

1. **Ownership isn't re-checked before the administrative entry is deleted.**
   - `rmSync(admin.entry)` at `:206` relies on the ownership proof from before `git worktree remove`.
   - When git's own removal fails part-way, it has often already deleted our entry, named `.git/worktrees/w`.
   - A concurrent `git worktree add` of any path ending in `/w` could reuse that name, and we would then delete it.
   - **Fix:** right before the `rmSync`, re-read `<entry>/gitdir` and delete only if it still points at our `.git`.
2. **False cleanup failure when nothing of ours remains.** If the ownership check throws (for example a failed `rev-parse --git-common-dir`), that error is always turned into a leftover (`:199, :221`). Start then aborts even when `git worktree remove --force` succeeded and every final check is clean. This fails safe, but it is a false failure. **Fix:** report the ownership-check error only when the fallback was needed (`!removed`) or something actually remains.
3. **An unproven entry can be named as a leftover.**
   - `:190` returns an unproven `entry` whenever exactly one candidate exists, and `:219` then reports it if it exists.
   - If a hook rewrote `.git` to point at another worktree's entry, start aborts after a clean removal and the recovery text names that unrelated entry.
   - It is never deleted, and the recovery text says to check its `gitdir` file first.
   - **Fix:** set `entry` only when ownership is proven. Otherwise report only "registration still listed" when the final listing shows it.
4. **Test gaps and weak assertions.**
   - The "validation succeeds, then removal fails" test (`config-runtime.test.mjs:1494-1504`) never checks that the success is reported. Add `originalFailure: /validated successfully/`.
   - Ownership found through the listing (a missing or rewritten `.git` file) is untested.
   - The link guard from F1 is untested.

## Checked and correct

- **Issue 1:**
  - The runtime no longer runs `git worktree prune`.
  - Every git removal names our exact path.
  - The fallback deletes only our directory and the one administrative entry proven ours. That entry must be a real directory directly under `<common dir>/worktrees`, its `gitdir` must resolve to our `.git`, and our directory must already be gone.
  - Shared metadata is never swept.
  - Path matching handles separators, trailing slashes, Windows case and real paths.
  - A failed common-dir or listing read stops start and deletes nothing beyond our own path.
- **Issue 2:**
  - Cleanup always runs, cannot throw, and checks the temporary directory, the worktree, the registration and the administrative entry.
  - Any leftover throws before `validateInWorktree` returns, so before the switch and before any write, with exit ≠ 0.
  - The original outcome stays in the output: the scrubbed error, the scrubbed diagnostics, or the success note.
  - The recovery commands are narrow and contain no prune. `git worktree remove --force` also works when the directory is already missing.
  - Exact paths appear only in the cleanup error. Nothing is written on that path, and the tests check the working tree for leaked paths.
- **Unchanged areas:** the C1 order, ref handling, the §5.2 text and resume are outside the diff and unchanged.
- **Tests:**
  - Regression 1 really runs the fallback: the log shows `worktree remove` failing, our entry ends up gone, and the unrelated entry is byte-identical.
  - The real-hook test covers the case the owner reproduced, without simulation.
  - Regressions 2–4 are meaningful.
  - Fault injection is test-only (an `--import` preload read only through `KORDRUN_TEST_FAULT`), deterministic, and labelled simulated.
  - The RED evidence (`evidence/001-red.md`) shows 7 tests failing and 1 passing before the fix, as expected.

Files reviewed:
- `<repository root>/tools/workflow/project-context.mjs`
- `<repository root>/tests/config-runtime.test.mjs`
- `<repository root>/tests/runtime-fixtures.mjs`
