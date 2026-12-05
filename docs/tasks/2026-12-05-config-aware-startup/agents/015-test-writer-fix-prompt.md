# D015 — test writer T1 (resume of W-tests) — repair round 1 tests

Review: agents/012-reviewer-continue-result.md; dispositions decisions.md D-04. Implementer I1 is
fixing M1, m3, m4, m5 and m7 concurrently (agents/013-implementer-i1-fix-prompt.md describes the
intended behavior). Add or strengthen tests in your owned files:
- M1: a post-checkout hook that exits 1. (i) During the real switch (new branch): the §5.2 "Startup
  stopped after switching" text, the correct current state, no task files, nothing rewound.
  (ii) During target validation (the hook fails in `git worktree add`): start refused, checkout
  untouched, `git worktree list` shows only the main worktree, no leaked temp dir, no temporary path
  in the output. Design hooks that fail only when intended (for example only in the temporary
  worktree, by checking the hook's cwd, or only on the real switch).
- The detached-origin recovery line ("previously detached <short>") with the manual
  `git switch --detach` command.
- m7/RT-09: a configured or bootstrap task directory missing task.json must give the
  "incomplete initialization" text, with no ENOENT and no absolute path. Remove the weak
  `/task\.json|initialization|ENOENT/` alternative.
- m3: a missing or malformed report argument in a configured repo gives an argument error, not L-04.
- m4: an adopted task whose trailing config-resolution record was deleted is still treated as
  configured (resume refuses with an integrity or initialization error, never as unconfigured).
Do not run suites until the coordinator tells you I1 has joined; then you will run them as the sole
runner. `node --check` is fine. Report the new tests and the behavior each one asserts.
