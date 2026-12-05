# D031 — test writer (resume of W-tests) — link-case recovery assertion, then the single run

I1 is changing `cleanupError` (D030: follow-ups/F001/agents/030-implementer-i1-recovery-prompt.md). In the
unguarded (link) case, the recovery now tells the user to remove the link itself first (`rmdir "<w>"` without /s
on Windows, `rm "<w>"` without -r on POSIX). Any `git worktree remove --force` line comes only after that step.

1. Write first. In the link-swap test, assert all of the following:
   - the recovery text contains a link-only removal step for our `<w>` path;
   - every `git worktree remove` line in the output comes after that step;
   - no `rmdir /s` or `rm -r` targets `<w>`.
   Keep the guarded-case assertions unchanged.
2. Wait for my message that I1 has finished, then run once on the stable snapshot and report the commands, the
   counts and the full output paths (scratchpad green2-*.txt):
   - `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs`
   - `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs`
   - `node --test tools/workflow/workflow.test.mjs`
   Report per-test status for the D029 additions, noting any skipped test and its reason. If something fails, do
   not touch production code: report the failure exactly.
