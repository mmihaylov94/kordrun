# D033 — test writer (resume of W-tests) — test-only preload fix and rerun

D032 (follow-ups/F001/agents/032-test-writer-run-result.md) found one failure caused by a test defect. The
preload's `rewrite-dot-git` interference cannot overwrite `<worktree>/.git` on Windows (EPERM), so that scenario
was never set up. Production code is unchanged since D032 and must stay untouched.

1. Fix only the preload in tests/runtime-fixtures.mjs. Try, in order: remove the file with the real (unwrapped)
   `rmSync`, then write it; or write a sibling file and rename it over; or clear the read-only attribute
   (`chmodSync(path, 0o666)`) first. Keep the precondition assertion that the damage was applied, and never
   weaken it. If none of these works on this machine, mark the test skipped with an explicit reason: "the
   rewrite could not be applied on this platform" (`t.skip`, decided at runtime from the preload log). Do not let
   it pass vacuously.
2. Then run once, as the only runner:
   - `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs`
   - `node --test tests/config-runtime.test.mjs`
   Save the output to the scratchpad as green3-f001.txt and green3-runtime.txt. plugin, config-contract and
   workflow are not re-run: the D032 evidence stays valid, because production code and their inputs are
   unchanged and runtime-fixtures.mjs is imported only by config-runtime.test.mjs.
3. Report the fix, the counts, the status of the rewrite test, and any skip with its reason.
