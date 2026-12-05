# D013 — implementer I1 (resume of W-impl-i1) — repair round 1

Review: agents/012-reviewer-continue-result.md. Dispositions: decisions.md D-04 (and D-05, which
accepts your deviations 1–2). Fix in your owned files only (plugin-runtime.mjs, start-task.mjs,
project-context.mjs):

- M1 (a): if `git switch`/checkout fails after the branch or HEAD actually changed (for example a
  post-checkout hook exiting non-zero), detect it by comparing the live `branch --show-current` /
  HEAD with the original, and raise the §5.2 "Startup stopped after switching" output (with D-03
  commands) instead of the raw git error. No automatic rewind.
- M1 (b): in validateInWorktree, mark the attempt before `git worktree add`, so the remove → rmSync →
  `git worktree prune` path runs whenever the attempt may have registered a worktree. Afterwards
  `git worktree list` must show only the main worktree. Include the first line of git's stderr with
  the temporary path scrubbed.
- m1: replace the literal U+FEFF in the plugin-runtime.mjs regex with `\uFEFF`.
- m3: in a configured repo, validate the report task argument (shape) before the tasks.root check,
  so a missing/malformed argument gets an argument error, not the L-04 text.
- m4: treat a task as configured when `config/NNN-resolution.json` files exist or record files are
  unreadable, in addition to the marker and config-resolution records.
- m5: in the hook path, check for `<task>/config/` before scanning records, and avoid statically
  loading config-loader.mjs in the hook (lazy import or a split module), keeping fail-soft nulls.
- m7: taskAt must map a missing task.json to the "incomplete initialization" message (no raw ENOENT
  or absolute path).

Keep legacy behavior and bytes unchanged. You may run `node --test tools/workflow/workflow.test.mjs`
and ad-hoc smoke checks in OS-temp repositories (including a post-checkout hook with `exit 1`). Do
not run tests/ suites (T1 is the runner) or `npm run check`. Report: changes, exact new messages,
scoped results.
