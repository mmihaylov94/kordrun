Both test-side failures are fixed, and the full group now passes.

**Command (repository root, Windows):** `node --test tools/workflow/workflow.test.mjs tests/plugin.test.mjs tests/config-runtime.test.mjs tests/config-contract.test.mjs`

**Result:** 171 tests, 169 passed, 0 failed, 2 skipped. The skips are the Windows-only executable-mode and file-symlink manifest cases in `workflow.test.mjs`, the same as in previous runs. I did not re-run `validate` or `npm run test:package`, which your log shows passing on e75296b1.

**Changes (only `tests/config-runtime.test.mjs`):**
1. The `RT-08 recovery commands depend on the branch mode` subtest for an existing remote branch is renamed to "existing remote branch: git branch -d plus the conditional update-ref -d fallback". It no longer asserts that no `update-ref` appears. It now requires the exact line `git update-ref -d refs/heads/feature/hook-remote <baseCommit>`. That line must come after the `git branch -d feature/hook-remote` line. Any restoring `git update-ref refs/heads/… <new> <old>` line is still forbidden. This also clears the parent test's failure.
2. In `n1 a post-checkout hook that exits 1 on the real switch…`, the failing hook is deleted before the test runs the printed recovery commands. A real user would remove their own hook the same way. Every assertion about the output is unchanged.

I added no test for the prune-skip branch, as instructed. The two prune-scope tests are unchanged and only cover the case where the worktree remove succeeds.
