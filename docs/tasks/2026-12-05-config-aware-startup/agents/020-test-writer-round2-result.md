I added three tests to `tests/config-runtime.test.mjs`. I have not run them, as instructed; `node --check` passes. I also added `rmSync` to the file's `node:fs` import.

**1. `n1 a post-checkout hook that exits 1 on the real switch of a remote-only branch prints both recovery commands`**
- A remote-only branch `feature/remote-hook` is started with `--branch`. The hook exits 1 only when `.git` is a directory, so it fails only on the real switch.
- It asserts:
  - The §5.2 output appears: "Startup stopped after switching:", "No task files were written." and "Nothing was rewound automatically.", with no raw "Command failed".
  - The state line shows the branch and "previously trunk".
  - The branch is still checked out at the remote tip, so nothing was rewound.
  - The commands appear in order: `git switch trunk`, then `git branch -d feature/remote-hook`, then the fallback `git update-ref -d refs/heads/feature/remote-hook <baseCommit>`.
  - No restoring `update-ref <ref> <new> <old>` line is printed, since a remote-only branch has no local commit to restore.
  - No task directory exists and no temp directory leaked.
  - The printed commands actually work. The test runs `git switch trunk`, then `git branch -d`, and falls back to the conditional `update-ref -d` if `-d` refuses, and the branch is gone afterwards.

**2. `prune scope: a refused start removes only its own temporary worktree entry, not an unrelated prunable one`**
- A separate linked worktree is created and its directory deleted, so git lists it as prunable. The test checks that precondition first. The post-checkout hook fails only in linked worktrees, and it is installed after the stale worktree is created.
- After the refused start it asserts:
  - Refs, tree and the full worktree porcelain output are unchanged, so the unrelated entry is still listed as `prunable`.
  - `.git/worktrees` holds exactly the same single administration entry as before, so only our temporary entry is gone.
  - The output has no `kordrun-validate` and no temporary path.
  - No temp directory leaked and no task directory exists.

**3. `prune scope: a successful start also leaves an unrelated prunable worktree entry alone`**
- With the same stale worktree, a normal start succeeds. The administration entries are unchanged, the entry is still `prunable`, and no temp directory leaked.

These depend on I1's D-06 changes: the `update-ref -d` fallback line in existing-remote mode, and `git worktree prune` running only when our temporary entry is still listed. The `prunable` assertions need a git version that reports it (2.31 or later).
