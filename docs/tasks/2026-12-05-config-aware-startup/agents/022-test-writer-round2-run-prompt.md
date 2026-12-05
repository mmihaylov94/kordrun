# D022 — test writer T1 (resume of W-tests) — fix and run the round-2 tests

I1 joined round 2 (agents/019-implementer-i1-round2-result.md). The coordinator ran the final
scoped route on e75296b1 (evidence/007-final-scoped-attempt1.log). Result: validate passed and
package passed, but the node --test group had 171 tests, 166 pass, 3 fail and 2 skipped. The
failures are test-side and come from the round-2 change:
1. `RT-08 … existing remote branch: git branch -d only` (tests/config-runtime.test.mjs:463-470)
   still asserts that no `update-ref` appears. D-06 n1 now requires the conditional
   `git update-ref -d refs/heads/<b> <baseCommit>` fallback in existing-remote mode. Update the
   assertion to require exactly that fallback form, still forbidding any restoring
   `update-ref <ref> <new> <old>` line. Rename the subtest accordingly.
2. `n1 a post-checkout hook that exits 1 …` (around :1348-1369): when the test runs the printed
   recovery commands, the failing hook is still installed, so `git switch trunk` is refused.
   Remove or neutralize the hook before executing the printed commands (it is the user's own
   hook, so a real user would do the same). Keep every assertion about the output.
The third failure is the parent test of item 1.

You are the sole runner. Run:
  node --test tools/workflow/workflow.test.mjs tests/plugin.test.mjs tests/config-runtime.test.mjs tests/config-contract.test.mjs
Also note the reviewer's limitation (agents/021-reviewer-final-result.md, item 1): the prune-scope
tests only reach the path where remove succeeds. Do not add a flaky test for the skip branch. Just
keep the existing tests. Report the commands, the counts and your changes. Edit only
tests/config-runtime.test.mjs.
