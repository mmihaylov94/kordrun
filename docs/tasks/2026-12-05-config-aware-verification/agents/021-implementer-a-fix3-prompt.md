# D021: implementer A (resume), repair round 2 (last allowed)

The independent re-review is in agents/020-reviewer-rereview-result.md; the dispositions are in the
"Re-review dispositions (D020)" table of decisions.md. Fix only these, in your owned files:

- r-1 `plugin/skills/test/SKILL.md` (about lines 40-41): "Only status current with verdict passed, or
  review-only with every applicable review-only rule reviewed, clears the local gate." Keep the rest
  consistent with lines 42-43.
- r-2 `tools/workflow/verification.mjs` reuse step (about :486-493): require
  `from.evidence.configuration.platform` to equal the reusing evidence's platform, otherwise diagnostic
  `evidence.reuse-mismatch` with pointer `/reuse/platform`. Same failure path and exit code as the other
  reuse mismatches.
- r-3 `verification.mjs` `boundaryMatch` (about :231): remove the `before === '/'` skip, so
  `file:///home/u/...` and `file:///tmp/...` are caught. A preceding path character must still
  suppress `src/tmp`-style relative matches; check that this still holds.
- r-5 `tools/workflow/plugin-runtime.mjs` (about :317-319): fix the `listBranchTasks` doc comment. An
  unparseable or linked task.json is returned as `{task, unreadable: true, error}`, not skipped.

The test writer is reworking tests in parallel and will add tests for r-2 and r-3. Do not edit test
files. As your scoped check, run the narrowest node commands you need (for example a quick inline
node -e check of boundaryMatch and the reuse path), not the full suite or whole test files.
Report changed lines, scoped checks and anything left open. Budget: about 15 tool calls.
