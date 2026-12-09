# D019 repair round 1 (W-impl-runtime, resume)

Read decisions/006-review-dispositions.md and agents/018-reviewer-result.md (findings m1, m2, m3, m4, m8).

Make these fixes in your own files only:
- **m1.** In tools/workflow/task-record.mjs, `enforceRouting` returns early when the event has no
  `agent` and no `skills` and its mode is new or resume.
- **m2.** Restrict skill names to ID_PATTERN in tools/workflow/routing.mjs (SEGMENT) and in
  task-record.mjs (SKILL_NAME). Pass literal pathspecs to git (`--literal-pathspecs` on the routing
  git calls).
- **m3.** In tools/workflow/dispatch-profile.mjs, an anchored specialist that is no longer declared
  gives `blocked` with diagnostic `agent.not-declared`. The diagnostic points to `--agent kordrun:<role>`.
- **m4.** Update the `--agent` help text in tools/workflow/plugin-runtime.mjs and the dispatch-profile
  USAGE string to describe decision 004 item 3.
- **m8.** In tools/workflow/audit-report.mjs, use `if (routing?.length)`.

W-tests adds the tests for m2 and m3 at the same time, in its own files. The coordinator is applying
prose changes to the docs and agent definitions; do not edit those.

Run these checks:
`node --test tests/dispatch-profile.test.mjs tests/profile-record.test.mjs tests/batch-record.test.mjs tests/route-record.test.mjs tests/routing-record.test.mjs tests/routing-agents.test.mjs tests/routing-skills.test.mjs tests/profile-report.test.mjs`

Report the changes, the actual results, and the exact message and diagnostic text for m3, so the tests
can match it. Do not commit. Report before you reach the turn limit.
