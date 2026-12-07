D045, W-docs (resumed): F001 repair round 1 of 2. Update the lock documentation for review findings F2, F3, F4 and F6b, in APPLY mode.

Review: follow-ups/F001/agents/042-reviewer-lock-result.md. Dispositions: follow-ups/F001/decisions.md F-D5. You own the
same files as in D041. In parallel, W-impl-a changes the takeover (prompt
follow-ups/F001/agents/043-implementer-a-repair1-prompt.md): a dead-owner takeover is now serialized by an exclusive
claim file `<git-dir>/kordrun/locks/<name>.lock.takeover`. An existing claim refuses with `task-locked`, and the
recovery text names the claim file and says that `<git-dir>` is the output of `git rev-parse --git-dir`.

1. **F4.**
   - In `docs/WORKFLOW_CONFIG_CONTRACT.md` §15, split the lock bullet from the following "Machine-local warnings in
     recorded evidence" bullet: restore the newline and the list marker.
   - Fix the record link: from `docs/` it must be `tasks/2026-12-06-step5-generalization-closeout/follow-ups/F001/`,
     not `../tasks/…`.
   - Check every link you added in D041 the same way.
2. **F2.** Document the claim file (one sentence in the contract, AUDIT.md and WORKFLOW.md), and its manual recovery
   together with the lock.
3. **F6b.** Wherever the recovery is documented, say that `<git-dir>` is the output of `git rev-parse --git-dir`. In a
   linked worktree `.git` is a file.
4. **F3.** Qualify the "container" claim and add two known limits:
   - a process-isolated Windows container that shares the host's name and a bind-mounted checkout counts as the same
     process space (win32 identity is host plus boot instant), so it could take over a live host lock it cannot see;
   - WSL1 is unverified; only WSL2 was probed.
   - Keep R3-1 as a known limit.
   - Put this in the contract §15 lock bullet and the roadmap known-limits paragraph.

Do not claim checks you have not seen. Report the diff per file.
