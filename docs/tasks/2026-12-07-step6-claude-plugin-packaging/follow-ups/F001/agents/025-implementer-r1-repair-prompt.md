# D025: F001 repair round 1, residual-window comment (W-impl, resumed)

The independent review (follow-ups/F001/agents/023-code-reviewer-r1-result.md) found no blockers. Its nit N-1 is
accepted. The residual-window comment above `publish()` in `scripts/plugin-package.mjs` (about lines 155-156) says the
window is "between the identity check and the rename". It actually runs from the claim `mkdirSync` to the rename: a
substitute folder created between the `mkdirSync` and the first `lstatIdentity` would be recorded as the claim and then
replaced. Correct the comment to say "between creating its claim and the rename". Keep it to the same two lines.

You own only `scripts/plugin-package.mjs`, and only that comment changes. No behavior changes. N-4 (an `lstatOrNull`
error on Windows replacing the move error) is rejected by the coordinator: it still ends as a typed `unexpected` with
no absolute path. W-test is adding tests in `tests/plugin-install.test.mjs` in parallel, so do not run the test suite.
`node --check scripts/plugin-package.mjs` is enough.

Report the exact before and after lines and the `node --check` result.
