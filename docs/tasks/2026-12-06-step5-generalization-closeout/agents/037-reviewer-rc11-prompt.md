D037 — W-reviewer, targeted re-review of the D036 test fix. Read-only.

Hosted Windows CI failed on PR #10 head 141857f: RC-11's forbidden-substring check `canary-a` matched the random
mkdtemp suffix of an echoed path (`kordrun-canary-a…`). W-tests changed only `tests/rename-compat.test.mjs` (around
lines 268-275): the forbidden values are now the full label token `canary-<label>-x7q2`
(agents/036-test-writer-rc11-result.md, with forced-suffix before/after evidence).

Check that the fix removes the false failure without weakening the leak check (`canaryPath` in
tests/step5-fixtures.mjs:44-47; the four cases at rename-compat.test.mjs:251-279), and that nothing else changed.
Reply in a few lines: blocker / no blocker, with file:line evidence.
