# F001 closure

Request: [prompt.md](prompt.md). Boundaries: cleanup correctness, regression tests, affected docs and audit
evidence only. C1 and C2 were preserved: the target is still validated in a temporary worktree before the
switch, and refs are never rewound automatically. Context: continued in the original session; all four reused
workers were resumed by their actual runtime IDs (context.md).

## Delivered

- **Issue 1 (F1-1).** `validateInWorktree()` no longer runs `git worktree prune`, and nothing sweeps shared git
  metadata. Before any destructive step, the temporary path must be a real directory (not a link or junction)
  inside this run's own `mkdtemp` parent. The worktree is then removed with `git worktree remove --force`.
  If that fails, the fallback removes only:
  - our worktree directory;
  - our single administrative entry. Its ownership must be proven: it is a direct child of
    `<common dir>/worktrees`, its `gitdir` resolves to our `.git`, and this is re-checked just before deletion.

  An entry whose ownership is not proven is never deleted or named.
- **Issue 2 (F1-2).** Any leftover, or a check that cannot be completed, throws a cleanup error. Start stops
  before the switch, `applyTask` and `initializeTask`: exit is non-zero, nothing is checked out, and there
  are no task files or records. The error contains:
  - the original outcome: success, the configuration's diagnostics, or the scrubbed hook or add error;
  - the leftovers;
  - narrowly scoped recovery commands. In the link case it says to remove only the link first (`cmd /c rmdir`
    on Windows, `rm` without `-r` on POSIX), and it never suggests a prune.

  Exact paths appear only in that output. A failed ownership check fails start only when the fallback was
  needed or something remains.
- **Docs.** The "always removed", "never printed" and prune-fallback wording was corrected in
  plugin/docs/WORKFLOW.md, docs/WORKFLOW_CONFIG_CONTRACT.md §15, docs/USER_WORKFLOWS.md, docs/CONFIG_LOADER.md
  and docs/workflow-config/VALIDATION_CASES.md §18. The last two also gained a file-lock limitation note.
- **Superseded parent claims (not rewritten).** These earlier statements are inaccurate after F001:
  - the "prune scope" decision in decisions.md D-06;
  - "always removed" in D-02 B2 and agents/004;
  - "prune fallback" in the parent plan;
  - the "prune-skip branch" limitation in the parent verification.

  F001 supersedes them; they remain as history.

## Tests

| Item (request) | Test(s) | RED | Final |
| --- | --- | --- | --- |
| 1 fallback plus an unrelated prunable worktree | simulated failing remove; real failing hook | fail, fail | pass, pass |
| 2 validation succeeds, then removal fails | simulated failing remove plus EBUSY; EBUSY only | fail, fail | pass, pass |
| 3 failed validation or hook plus failed cleanup | invalid target; failing hook (subtests) | fail | pass |
| 4 normal cleanup | directory, parent and registration gone | pass | pass |
| review additions | link swap (real junction); `.git` deleted; `.git` rewritten; ownership check after a clean removal; ownership check when the fallback is needed | not run | pass |
| 5 existing behaviour | config-runtime, plugin, config-contract, workflow, package | not run | pass (2 pre-existing skips) |

Evidence: evidence/001 (RED), 004, 007, 008, 010, 011 and 013 (final). Simulated faults use the test-only preload
and are labelled "simulated" in test names. Real Windows file locks were not tested.

## Review

- D026: 1 major and 4 minor findings, all accepted (D-08).
- A coordinator- and test-writer-raised completion of F1: the link-case recovery text (D030, D-09).
- D034: every finding closed. One new minor finding (PowerShell `rmdir` alias), accepted and fixed in D036.
- D037: code gate and docs check closed; a wording point was applied (D-10).
- Repair rounds used: 1 of 2. The coordinator's pre-review observation (evidence/003) matched the reviewer's
  minor 3.

## Remaining limitations and gates

- **Not tested:** real Windows file locks; real link swaps by a hook (the swap is preload-simulated, the junction
  is real); Linux runs other than hosted CI.
- **Known behaviour:**
  - a short time-of-check window between the path guard and `git worktree remove --force`;
  - in the link case the empty temporary parent is left behind for manual removal;
  - in Git Bash, `cmd /c` gets its `/c` rewritten into a path, so the command fails harmlessly.
- **Remaining gates:** commit, push without force, update PR #5, and the Linux and Windows CI on the final head.
  The coordinator records these as delivery evidence. No merge.
