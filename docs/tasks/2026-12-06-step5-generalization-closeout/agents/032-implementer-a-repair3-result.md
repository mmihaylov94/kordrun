Actual result of D032 (W-impl-a repair round 3, SF-1), as returned in the final completion notification (an interim
notification said its scoped tests were still running). Harness entities `&lt;`/`&gt;` restored to `<`/`>`.
Usage reported: 44 tool uses, 1230127 ms (cumulative for this run).

---

SF-1 is fixed: both writers now take an exclusive per-task write lock, and a second writer refuses at once and changes nothing. All four scoped test files pass (179 tests, 0 failures). Nothing was committed or pushed, and I edited only the files assigned for round 3.

## Design
- **Where the lock lives:** `<git-dir>/kordrun/locks/<first 24 hex characters of sha256(taskPath)>.lock`, found with `git rev-parse --git-dir`. I chose Git's per-worktree directory over the brief's suggested `<task>/.kordrun-write.lock`:
  - Git never tracks that directory, so the lock cannot be committed and never appears in `git status`.
  - The recorder, fingerprint and report flows only read the working tree, so they never see it, with no exclude rules needed.
  - Each worktree holds exactly one physical copy of a task directory, which is exactly what two concurrent writers share.
- **Taking the lock:** an atomic `wx` create, holding `{kind, schema_version, task, pid, host, created_at, token}`.
- **What it covers:** both writers now read the records, write the evidence, write the records and write the views while holding the lock. This applies to `appendConfigResolution` and `appendTaskOverride`. Reading the records inside the lock matters, because that is where the next number is chosen.
- **A held lock** fails immediately; there is no wait loop, so a hook cannot hang. Override and resume exit 3 with `task-locked`. The message names the task and the holder's process ID and start time, says nothing was changed, and explains the stale rule and how to remove the lock by hand.
- **When a lock counts as stale:**
  - its host is this machine and its process is no longer running; or
  - the lock file is older than 10 minutes. A holder writes one evidence file, at most two records and the views, which takes well under a second.
  - A young lock from another host is never treated as stale.
- **Takeover:** the stale lock is renamed atomically, and the moved bytes are checked against what was judged stale. If another writer replaced it in the meantime, that lock is put back and this writer refuses. After a takeover, the lock is created once more.
  - The takeover is reported in the resume notes, or in a new override output field `stale_lock`.
  - Evidence and records are never deleted or rewritten.
- **Release** happens in `finally`, and only while the lock still holds our own bytes.
- **Round-2 set-aside** for a single killed writer is unchanged. A killed writer now also leaves its lock behind, and the next writer takes it over and reports it. OV-22 now asserts both.

## Changes (file:line)
- `tools/workflow/task-record.mjs`:
  - New imports: `linkSync`, `hostname`, `dirname`.
  - `:22-23`: `TASK_LOCKED` and `STALE_LOCK_MINUTES`.
  - `:850-854`: `appendConfigResolution` now wraps `appendConfigResolutionLocked`.
  - `:898-975`: `taskWriteLockPath` (exported), `readLock`, `staleReason`, `takeOverLock`, `lockedError` and `withTaskLock` (exported).
  - `:1005-1009`: `appendTaskOverride` now wraps `appendTaskOverrideLocked`.
- `tools/workflow/plugin-runtime.mjs`:
  - `:14`: import `TASK_LOCKED`.
  - `:441`: a takeover becomes a resume note.
  - `:639`: the override output gains `stale_lock`.
  - `:643`, `:650` and `:709`: a held lock maps to the `task-locked` precondition, exit 3, for override and resume.
- `plugin/docs/AUDIT.md:167-170` and `plugin/docs/WORKFLOW.md:138-140`: one sentence each on the lock.
- `tests/override-runtime.test.mjs`:
  - OV-22 now asserts that the killed writer left its lock behind and that the retry took it over (`stale_lock` reported, lock gone).
  - OV-23 (`:578-650`): a test-only preload runs a second writer synchronously after the first has written its evidence and before its first record. This is done twice: override against override, then resume against resume after a committed configuration change. Each time the second writer exits 3 `task-locked` and the first succeeds. There are no extra or set-aside files, and resume, `report` and `dispatch-profile` all verify. The lock is released, and a retry by the refused writer works.
  - OV-24 (`:652`):
    - A live lock refuses with nothing changed and the lock untouched, and the lock is invisible to `git status --ignored`.
    - A young lock from another host refuses.
    - A dead process's lock on this host is taken over and reported, leaving no moved-aside file behind.
    - A live lock older than 10 minutes is taken over by resume, which reports it in its notes.

## Scoped commands and counts
- `node --test tests/override-runtime.test.mjs`: 24 of 24 pass.
- `node --test tests/config-runtime.test.mjs`: 101 of 101 pass.
- `node --test tests/plugin.test.mjs`: 13 of 13 pass.
- `node --test tests/verification.test.mjs`: 41 of 41 pass.

## Limits and not done
- I did not run OV-23 against the round-2 code to watch it fail, because that would mean reverting files in a shared working tree.
- **A narrow takeover gap remains.** It needs a stale lock plus three writers interleaving in a specific way. If the put-back fails because a third writer has already created a new lock, the moved lock stays as `.stale-<uuid>` for inspection. The writer that was displaced and the third one could then both proceed.
- **Unlocked writes, outside SF-1:**
  - `record --input` is not locked. It writes no resolution evidence, and its `wx` record writes cannot corrupt evidence.
  - Start's first resolution (`initializeTask`) is not locked either, since the task is brand new at that point.
- The error message shows the lock path after the root is scrubbed, as `<repository>/.git/...`. In a linked worktree it shows that worktree's Git directory instead.
