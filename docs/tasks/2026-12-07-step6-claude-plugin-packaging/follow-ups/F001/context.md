# F001 context

- **Parent task:** `docs/tasks/2026-12-07-step6-claude-plugin-packaging`, feature branch
  `feat/2026-12-07-step6-claude-plugin-packaging`.
- **PR:** https://github.com/mmihaylov94/kordrun/pull/11. It is open and marked ready (not draft), and mergeable.
- **Observed head:** `85bea286a3976916d0a61c77f0ea820d6d75db40` (audit closure commit). Local, PR and remote heads are
  equal. `origin/main` is still `d7cb89e`.
- **Working tree:** clean. The locally evaluated `evidence/ci/002/` was deleted earlier at the owner's request; its
  result lives in the PR body.
- **Context mode:** continued. This is the same parent conversation and session
  `30a9f125-d418-45fe-9365-5c18d42c0193`, rebound with runtime resume and bind. Configuration is not recorded
  (unconfigured repository).
- **Installed artifact:**
  - The live-accepted candidate was `0.2.0-dev.0.d2f83c14b7b2` (source_hash `d2f83c14b7b2…`; evidence/007).
  - The personal install used to run this coordinator is `0.2.0-dev.0.2c26b796b737`, unchanged.
  - `scripts/plugin-package.mjs` is not part of the artifact: the artifact is the plugin allowlist plus the runtime
    files, the assets and the generated package.json.
- **Previous checkpoint:** delivery `published` on `de17adc` (record 49), with open items "closure head checks, head
  recheck, ready (observed in the PR)" and "merge left to the owner". The PR was marked ready after the closure head
  passed.
- **Original workers in this parent session**, all completed and resumable here with SendMessage:
  - W-impl, kordrun:implementer, `a1a96463507283957`;
  - W-test, kordrun:test-writer, `a045273d0a08e99b7`;
  - W-review, kordrun:code-reviewer, `add8de6ecdefaa134`;
  - W-docs, kordrun:docs-updater, `a9b96223273bfa5a5`.

  dispatch-profile decides each reuse.
- **Finding (from the owner's review):** R-1, Linux installer race. `installPlugin` checks that `skills/kordrun` is
  absent, stages, re-verifies, then calls `renameSync(staging, target)`. POSIX `rename` replaces an empty destination
  directory. The owner's review reproduced it in WSL through the `beforeCopy` seam: the install reported success, the
  original inode was replaced and the mode changed from 0700 to 0755.
- **Related earlier disposition:** m9b (decisions.md), "A concurrent install racing an empty folder fails safely (no
  content lost)", was recorded as a documented limit. R-1 shows that statement is wrong on Linux, so the docs line
  "Known limit" must be corrected.
- **Repair rounds:** none spent on R-1 so far. m9b was a rejection with a documented limit, not a repair attempt.
- **Missing evidence:** the owner's WSL reproduction itself is not in the audit. F001 adds its own reproduction as the
  failing regression run on the current head.
