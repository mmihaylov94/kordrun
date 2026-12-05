# D029 report: F001 repair round 1 tests (written, not run)

I ran no suite and no test. The only commands I executed were `node --check` on the two owned test files and on a generated copy of the preload. All three parse. I did not read or edit any other file.

## Fixture changes (`<repository root>/tests/runtime-fixtures.mjs`)

`project.faults()` has three new options. The preload that implements them is still read only through `KORDRUN_TEST_FAULT`, and every injected fault is logged.

- **`failCommonDir`:** makes `git rev-parse --git-common-dir` fail with status 1. The runtime only runs that command while cleaning up. The log entry is `{args:['rev-parse','--git-common-dir'], failed:true, simulated:true}`.
- **`linkTo: <absolute dir>`:** at the start of cleanup, the preload deletes `<parent>/w` and puts a junction (a symlink on POSIX) to that directory in its place. It logs `{fn:'interfere', kind:'link'}`.
- **`dotGit: {remove:true}` or `{pointAt:<entry dir>}`:** at the same moment, it deletes `<worktree>/.git` or rewrites it to `gitdir: <entry>`. It logs `kind:'remove-dot-git'` or `'rewrite-dot-git'`.

The interference runs once. Its trigger is the first cleanup step, the real removal of the `task.json` file the validation wrote. If cleanup order changes, a fallback trigger fires just before the first `rev-parse --git-common-dir`, `worktree list` or `worktree remove`. The worktree path comes from the observed `worktree add` call. Each test asserts that the interference was logged, so a missed trigger shows up as a failure, not a silent pass.

## Tests (`<repository root>/tests/config-runtime.test.mjs`)

**1. Success outcome reported.**
- The "validation succeeds, then removal fails" test now passes `originalFailure: /validated successfully/`.
- I added the same assertion to the EBUSY-only test, since validation succeeds there too.

**2. Link guard (F1).** The test is "F001 (simulated link swap) a temporary worktree path replaced by a link to another worktree is never removed through git".
- **Setup:** `otherWorktree(p)` creates a registered worktree, `other-worktree`, with an untracked `uncommitted.txt` and an uncommitted edit to `README.md`. It records the worktree's files, its `git status`, its `.git/worktrees/other-worktree` metadata and its `git worktree list` block. The test skips with the reason from `tryLink` if the junction cannot be created (EPERM).
- **Expected:**
  - The start fails before the switch, with the branch and HEAD unchanged, no task directory and no records.
  - The other worktree's state is identical to what was recorded.
  - No logged `git worktree remove` targets `kordrun-validate-*` or `other-worktree`, and there is no prune.
  - The output names the cleanup failure and says the path was "not our directory" (`/not our (temporary )?(worktree )?directory/i`).
  - The task tree has no absolute temporary path.
- **Result against the pre-repair code:** it should fail. `git worktree remove --force` resolves the link and removes the other worktree, including its uncommitted changes. This is the F1 hazard.

**3. Ownership found through the listing.** Two tests share the helper `listingCase(t, slug, damage, makeDotGit)`.
- **Setup:** there is an unrelated prunable stale worktree. Every `git worktree remove` is simulated to fail, so the fallback is the only route. The simulated damage to `<worktree>/.git` is:
  - (a) the file is deleted, so ownership has to come from the listing plus the `gitdir` match;
  - (b) the file is rewritten to point at the stale worktree's entry.
- **Always asserted:**
  - The log shows the damage and the failed remove.
  - There is no prune.
  - The stale entry exists with byte-identical metadata, and is still listed as prunable.
  - The output never contains `stale-worktree`.
- **Then, depending on the exit status:**
  - If the start succeeds, our temporary directory and entry are gone, only the stale entry remains, and the configuration status is `recorded`.
  - If the start fails, `assertCleanupFailureStopped` applies, with `/validated successfully/` required.
- **Expected:**
  - (a) should succeed, because our entry is proven through the listing and removed.
  - (b) should fail with only our paths named. The rewritten file points at an entry that is not ours, so ownership is not proven, our registration stays listed, and the unrelated entry is never named (Minor 3).
- **Why the branch:** the brief allows "succeeds fully or fails with only our paths named", so each test accepts either outcome and asserts the matching invariants.

**4. No false failure (Minor 2).** I could isolate this with the preload, so I added two tests.
- **"F001 (simulated) a failing ownership check after a clean removal is not a startup failure"**
  - `failCommonDir` is set and the real `worktree remove --force` runs.
  - The log must show the simulated failure and a successful remove.
  - The start must succeed with `status: recorded`.
  - There must be no leaked directory, only the main worktree listed and no entry of ours.
  - This should fail against the pre-repair code, which turns the ownership error into a leftover.
- **"F001 (simulated) a failing ownership check still fails the start when the fallback was needed"**
  - Both `failCommonDir` and `failWorktreeRemove` are set, with an unrelated stale worktree present.
  - The start must fail through `assertCleanupFailureStopped` with `/validated successfully/`.
  - The output must mention the ownership problem (`/ownership|git-common-dir|administrative entry/i`).
  - The stale entry must be unchanged and never named.

## Notes for the coordinator

- The recovery text always prints `git worktree remove --force "<parent>\w"`. In the link case, a person who copies that line would remove the other worktree through the junction. I did not assert anything about this because D028 does not specify it. Consider having the link case omit that command.
- Test 4a requires the log to show the `--git-common-dir` call. If I1 makes the ownership check lazy, so that it is never called after a clean remove, that assertion would fail even though the behaviour is correct. The same applies to the first run of 4b.
- Nothing is verified yet. I need a single run on the stable snapshot, and real Windows file locks are still untested.
