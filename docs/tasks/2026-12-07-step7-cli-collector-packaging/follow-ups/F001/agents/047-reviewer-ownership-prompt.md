# D047: W-reviewer, follow-up F001 review of the collector install directory ownership fix

Follow-up round F001 on the step 7 task, PR #12, base head 4796461. Review the uncommitted diff (`git diff` against
HEAD) and the new test file.

- Plan and acceptance: follow-ups/F001/plan.md (F001-1, F001-2, acceptance 1-5).
- Reproduction: follow-ups/F001/agents/045-tests-ownership-regression-result.md (cases 1, 2, 4 failed on 4796461).
- Implementation: follow-ups/F001/agents/046-impl-ownership-fix-result.md.
- Coordinator scope decision: follow-ups/F001/decisions/001-scope-of-owned-deletes.md (upgrade and recovery deletes of
  `app*` stay recursive).
- Changed files: tools/workflow/collector.mjs, tools/cli/lifecycle.mjs, tests/kordrun-collector-ownership.test.mjs,
  package.json (test script). Docs are being updated in parallel by W-docs (USER_WORKFLOWS, AGENT_AUDIT); they are not
  part of this review.

Check in particular:
1. Can `check` or first `init` still change anything (files, settings, tasks, state, release store) before the
   `collector-dir-not-empty` refusal? Is any ordering wrong between preflight and `mutating`?
2. Can `remove` (or `collector.mjs uninstall`) still delete a file or folder Kordrun does not own, including through a
   link or junction, a name that only looks owned (for example a regular file named `app`, a folder named
   `install.json`), or a race? Is the empty-directory removal safe?
3. Are interrupted setups (pending init, switch marker, first-install leftovers) still recoverable, and could the new
   first-install refusal in `installCollector` block a legitimate recovery or a managed re-install?
4. Do the regression tests drive the packaged CLI and actually assert the acceptance (untouched directory bytes, no
   state, plugin or task created; kept entries; registrations, data and settings intact)? Would they have failed
   before the fix?
5. Regressions in existing behavior (`install_removed` consumers, messages with paths, Linux paths).

Focused checks are running on this snapshot; their results will follow if you need them for closure.

Report blocker/major/minor/nit findings with file:line and evidence. Start your final message with the line
`D047 result: W-reviewer ownership review`.
