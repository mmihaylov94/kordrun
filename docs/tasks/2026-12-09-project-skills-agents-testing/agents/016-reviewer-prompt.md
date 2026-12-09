# D016 independent code review (W-reviewer, kordrun:code-reviewer, new)

Task: docs/tasks/2026-12-09-project-skills-agents-testing. The request is in prompts/001.md. The plan is
agents/002-planner-result.md, amended by agents/005-planner-revision-result.md (revision 2 wins). Decisions:
- decisions/002-critique-dispositions.md
- decisions/003-test-writer-default-blocker.md
- decisions/004-wave1-join.md
- decisions/005-a2-join.md
- questions/001-qa.md

The frozen snapshot is the working tree on branch feat/2026-12-09-project-skills-agents-testing, HEAD
69d000c, with uncommitted changes. The content fingerprint is f09a835ad2d928e5715dbb0c6e037c4d5a9ce5a689902d2d42df8b4cf1b3392e
(evidence/001-content-manifest.json). Review `git diff origin/main` plus the untracked files:
- tools/workflow/frontmatter.mjs
- tools/workflow/routing.mjs
- tests/routing-*.test.mjs, tests/config-specialists.test.mjs, tests/test-writer-routing.test.mjs,
  tests/routing-fixtures.mjs, tests/fixtures/capture-routing-replay.mjs, tests/fixtures/routing-replay/

Ignore docs/tasks/** apart from the files named here.

Worker reports, with each worker's own test runs:
- A1: agents/006-impl-a1-result.md
- A2: agents/012-impl-a2-result.md
- B: agents/010-impl-b-result.md and agents/011-impl-b-default-result.md
- W-tests: agents/014-tests-integrated-result.md and agents/015-tests-replay-cost-result.md

The full `npm run check` is running now on this snapshot. I will send you its actual result when it
finishes. Do not close the gate until you have it.

Review independently against the request and the acceptance criteria. Look in particular at:
1. Correctness and backward compatibility of the recorder changes. Historical records must replay and
   render byte-identically. The new-event rules must be enforced only on new events. The fail-closed
   path must work. Resume and replacement inheritance must hold. The agent-change reason must be checked.
2. Security and robustness of the repository checks: git command use, paths, links, size limits, and
   the hook path staying free of new imports.
3. Whether the tests prove the behavior rather than restate it. Watch for weakened assertions in the
   existing tests that were edited:
   - config-loader, config-v2 (the `asBeforeDefaultsChange` mapping)
   - validator-profiles
   - dayflow-equality DE-02
   - historical-resume HR-02..04
   - profile-report
   - plugin, plugin-install
4. Whether the replay measures something real, and whether it is labelled honestly.
5. Whether the docs and protocol match the code, and do not overclaim. Two corrections are already
   known and queued (decision 005: the `usage.agent-anchor` mention in WORKFLOW.md, and the
   replacement-inheritance wording); do not re-report those.
6. Packaging: the runtime inclusion list, and test registration in package.json and the shards.
7. Request coverage: skills (path and purpose only, read on demand, resume reuse, manual-only, and the
   translation, copywriting and unrelated coverage); agents (eligibility, existing slot, independent
   review, route limits, fallback, audit attribution); testing (lightweight work stays with the
   implementer, compact handoff, Sonnet/medium with overrides, same-worker repairs, failing-first
   tests for bugs, verification reuse).

Report prioritized findings (blocker / major / minor), each with file:line evidence and a concrete fix.
Read-only. Budget your turns: report before the limit, and mark anything you could not verify.
