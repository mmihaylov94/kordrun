# D026 — code reviewer (resume of W-reviewer) — targeted independent review of F001

Same task, follow-up F001. The request is follow-ups/F001/prompt.md; read it in full. Plan and design:
follow-ups/F001/plan.md. The snapshot under review is frozen at fingerprint 48345a8b…
(follow-ups/F001/evidence/002-content.json). The test writer may make test-only renames during your review;
the production code is frozen.

Review `git diff 5fc0cde -- tools/workflow/project-context.mjs tests/config-runtime.test.mjs tests/runtime-fixtures.mjs`
against the request and the actual code. Read the code, not only the implementer's report
(follow-ups/F001/agents/024-implementer-i1-fix-result.md is context, not evidence). RED evidence:
follow-ups/F001/evidence/001-red.md.

Focus:
- **Issue 1:** can any path still remove, prune or modify another worktree's registration, administrative
  entry or directory, or shared git metadata? Is ownership proven before every destructive step? Consider
  edge cases: a missing `.git` marker, a hook that rewrites `.git`, several entries, a failed
  common-dir/listing read, Windows path case, separators and realpath, links, and a `worktree add` that
  failed before or after registration.
- **Issue 2:** does every cleanup leftover or check failure stop start before the switch and before any
  task or record write, with exit ≠ 0? Can a false cleanup failure occur when nothing of ours remains? Is the
  original outcome (success, invalid configuration, thrown error or hook failure) always kept? Are the
  recovery commands correct, narrowly scoped and free of `git worktree prune`? Do exact paths appear only in
  the cleanup-error output, and can they reach committed audit evidence?
- No change to the C1 ordering, ref handling, the §5.2 text or resume.
- **Tests:** does regression 1 really exercise the fallback? Are regressions 2–4 meaningful? Is the fault
  injection test-only, deterministic and clearly labelled simulated? Are any assertions weak?

Return prioritised findings (blocker/major/minor), each with file:line evidence and a concrete correction,
and state whether your code gate is closed. Keep it compact.
