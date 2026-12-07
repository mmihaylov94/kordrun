I made the F2, F3, F4 and F6b documentation edits in four of the D041 files. The other D041 files needed no change. I changed no code, tests or task audit, and I ran no tests.

**Diff per file**

1. **`docs/WORKFLOW_CONFIG_CONTRACT.md`, §15 task write lock bullet**
   - **F4:** the lock bullet and "Machine-local warnings in recorded evidence" were fused on one line (`…F001/)).- **Machine-local…`). They are split again, with the newline and `- ` list marker restored.
   - **F4:** the record link is now `tasks/2026-12-06-step5-generalization-closeout/follow-ups/F001/`, not `../tasks/…`.
   - **F2:** added the sentence "A takeover is serialized by an exclusive claim file `<git-dir>/kordrun/locks/<name>.lock.takeover`; an existing claim refuses with `task-locked`." An existing takeover claim is also added to the list of refusals.
   - **F2 and F6b:** the recovery now reads "remove `…<name>.lock` (and `<name>.lock.takeover` if it exists) only when sure…". Added: "`<git-dir>` is the output of `git rev-parse --git-dir` (in a linked worktree `.git` is a file, so use that output)".
   - **F3:** two new known limits. A process-isolated Windows container that shares the host's name and a bind-mounted checkout counts as the same process space, so it could take over a live host lock it cannot see. WSL1 is unverified (only WSL2 was probed).
   - **F3:** I added a sentence qualifying the "container" claim: other container cases are refused as a foreign process space only where the PID namespace or boot ID differs (Linux). This comes from reading the code, not from a test.
   - R3-1 is kept as a known limit.

2. **`docs/WORKFLOW_PLATFORM_ROADMAP.md`, "Known limits (closeout)"**
   - Added the two F3 limits after R3-1.
   - Extended the recovery with the `.takeover` claim file and the `git rev-parse --git-dir` definition of `<git-dir>`.
   - Added a sentence that the claim file serializes a dead-owner takeover and that an existing claim gives `task-locked`.

3. **`plugin/docs/WORKFLOW.md`**
   - The recovery now names the `.lock.takeover` claim file and says an existing claim also exits 3.
   - Added the `git rev-parse --git-dir` definition and the linked-worktree note.

4. **`plugin/docs/AUDIT.md`**
   - Added the claim-file sentence and the recovery covering both files.
   - Added the `git rev-parse --git-dir` definition and the linked-worktree note.

**Link check**
- The roadmap link `tasks/2026-12-06-…/follow-ups/F001/` was already correct from `docs/`, so I left it.
- The `../tasks/…` links in `docs/workflow-config/VALIDATION_CASES.md` are correct from `docs/workflow-config/`, and D041 added none there.
- The plugin docs and skills contain no links added in D041.

**Not edited**
- The three skills: their clause has no recovery path or `<git-dir>` text, so no change was needed.
- `VALIDATION_CASES.md`: I did not change the OV-23 to OV-27 entry. I have not seen W-impl-a's final change or any new test titles for the claim file. If W-tests adds a claim-file test, that entry needs a line for it.

I wrote the claim-file behaviour from your prompt, not from the code. Check it against W-impl-a's final text, in particular whether the recovery message says `<name>.lock.takeover` exactly.
