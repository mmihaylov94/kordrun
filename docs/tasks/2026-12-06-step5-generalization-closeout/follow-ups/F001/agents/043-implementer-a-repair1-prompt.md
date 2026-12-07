D043, W-impl-a (resumed): F001 repair round 1 of 2. Make your lock takeover race-free (review findings F2 and F6b).

Review: follow-ups/F001/agents/042-reviewer-lock-result.md, verdict no merge blocker. Dispositions are in
follow-ups/F001/decisions.md F-D5. You own `tools/workflow/task-record.mjs` (lock section only). W-tests and W-docs
work in parallel on tests and docs.

1. **F2.** Replace the rename-and-compare takeover (`takeOverLock`) with a claim file:
   - Create `<lock>.takeover` exclusively (`wx`). Its content is
     `{kind: 'kordrun-task-write-lock-takeover', schema_version: 1, task, pid, process_space, created_at, token}`.
   - If the claim already exists, refuse with `task-locked`. The holder is the stale lock's holder; the reason is
     `another Kordrun command is taking over this lock`.
   - Under the claim:
     - Re-read the lock. Unlink it only if its bytes still equal the text that was judged stale; otherwise refuse with
       the existing `the lock changed while this command was checking it`.
     - Create our lock (`wx`). If that fails, refuse as now.
   - Release the claim in `finally`, and only while it still holds our bytes.
   - The lock is never renamed away, so nothing has to be put back. A claim invalid as a file (a directory or a link)
     is refused like an invalid lock file.
   - Keep the stale note text unchanged. Other filesystem errors stay redacted as now.
2. **F6b.** The recovery text must also say how to find `<git-dir>` and name the claim file. Proposed:
   `... remove <git-dir>/kordrun/locks/<name>.lock (and <git-dir>/kordrun/locks/<name>.lock.takeover if it exists) and retry; <git-dir> is the output of git rev-parse --git-dir.`
   W-tests will assert these: the substring `<git-dir>/kordrun/locks/<name>.lock.takeover` and the phrase
   `git rev-parse --git-dir`. Keep "nothing was changed", "Retry when it has finished" and the label.
3. F6a is not changed (decisions F-D5).

Verification: `node --check`, plus your scratch smoke check extended for the claim:
- an existing claim refuses, and both files are kept;
- a successful takeover leaves no claim file;
- a lock that changed between judgement and claim refuses;
- a directory at the claim path refuses.

Keep scratch output paths out of your report: write `<scratch>` for the session scratch directory. Do not run the
shared suites. Report: the diff summary, the final message templates, and the smoke output.
