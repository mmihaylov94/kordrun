I added and strengthened the repair-round tests in `tests/config-runtime.test.mjs`, but did not run any of them. As instructed, I only syntax-checked the file with `node --check`, and it passes. I'll run the suites once you tell me I1 has joined. I changed no other files.

The hooks tell the real switch from the validation worktree by checking `.git`. It is a directory in the main worktree and a file in a linked worktree.

**New tests**
- **M1(i), `M1(i) a post-checkout hook that exits 1 during the real switch…`:** the hook exits 1 only when `.git` is a directory, so it fails only on the real switch. The test asserts:
  - the output contains "Startup stopped after switching:", "No task files were written." and "Nothing was rewound automatically.", and not the raw "Command failed";
  - the state line shows the new `feature/…` branch and "previously trunk", the branch is still checked out, and HEAD equals the base;
  - the output contains `git switch trunk`, `git branch -d <b>` and `git update-ref -d refs/heads/<b> <base>`;
  - no task directory exists, no leaked temp directory, one worktree, and no temporary path in the output.
- **M1(ii), `M1(ii) a post-checkout hook that fails inside the validation worktree…`:** the hook exits 1 only when `.git` is a file, so it fails only in the temporary worktree, and prints "hook refused the worktree" to stderr. The test asserts:
  - start is refused with no "stopped after switching" text, and nothing is switched;
  - refs, tree and status are unchanged. The exclude file may only gain the documented `/.dayflow/` lines (the `localExcludes` option);
  - the worktree list shows only the main worktree, `.git/worktrees` is empty or absent, and there is no leaked temp directory;
  - the output has no `kordrun-validate` and no temporary path;
  - the output shows the first line of git's output, matching `hook refused the worktree` or `<temporary worktree>`;
  - no `feature/*` branch exists and no task directory was written.
- **Detached origin, `the detached-origin recovery line…`:** start from a detached HEAD, with a hook that dirties the tree after the switch (the same trigger as the existing RT-08 test). The test asserts:
  - "previously detached <short>", where the short hash is a prefix of the original commit;
  - `git switch --detach <origCommit>` appears before `git branch -d <b>`;
  - there is no `git switch trunk`;
  - HEAD equals the base, the new branch is still checked out, and no task directory exists.
- **m7/RT-09, strengthened in place:**
  - A configured task directory with `task.json` removed is refused by `resume`, `bind` and `record`. Each must say "incomplete initialization", with no ENOENT or stack and no root, tmp or home path, via the new `assertIncompleteTask` helper.
  - A bootstrap task with `task.json` removed gets the same checks on `resume`.
  - The weak `/task\.json|initialization|ENOENT/` alternative is gone.
- **m3, `m3 a missing or malformed report argument…`:** in a configured repo, `report` with no argument, `report --follow-up F001`, `report ../escape`, `report Work/Audit/Upper` and `report work\audit\x` must each fail with a non-empty message that never contains the L-04 text or "outside tasks.root". Control checks: a well-formed `docs/tasks/<id>` still gets the L-04 text, and a valid task reports successfully.
- **m4, `m4 an adopted task whose trailing config-resolution record was deleted…`:** an adopted task (checkpoint record, then adoption) must refuse `resume` in all four cases below. Each refusal must not print "configuration not recorded" and must match `incomplete|integrity|missing|evidence|sequential|never resumes unconfigured`.
  - The trailing record is deleted and the configuration is still committed.
  - The trailing record is deleted and the configuration is also removed. This is the case that used to degrade silently, and it also checks that `config/001-resolution.json` is left alone.
  - The trailing record is unreadable.
  - A legacy task's only record is deleted and the configuration is removed.

**Messages these tests depend on**
- I1's "Startup stopped after switching" text, the state line and the D-03 commands.
- "incomplete initialization", for a missing `task.json`.
- The existing "initialization incomplete", for a task with no resolution record.
- m3 and m4 match only loosely, since their exact new messages weren't specified.
- M1(ii) assumes git's first output line, or the `<temporary worktree>` placeholder, appears in the error. If I1's output doesn't include it, that assertion will fail and I'll review it when I run.
