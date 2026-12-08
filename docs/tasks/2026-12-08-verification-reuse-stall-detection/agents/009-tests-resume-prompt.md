# D009 — resume W-tests (D008 partial at the 60-turn limit)

Continue the same assignment (agents/008-tests-prompt.md). Written so far: `tests/config-v2.test.mjs`,
`tests/verification-route.test.mjs`, `tests/device-scope.test.mjs`, `tests/verification-v2-fixtures.mjs` and the
listed existing-assertion changes. Remaining, in this order: `tests/progress-classifier.test.mjs` (deterministic
clocks), `tests/progress-runtime.test.mjs`, `tests/verification-dayflow-shape.test.mjs`, then the `package.json`
`scripts.test` entries for all seven new test files (not the fixtures module). Budget turns: write each file in as few
edits as possible and defer test runs to the end (one `node --test` per new file at most). If you approach the cap,
stop and return the report with what remains instead of continuing.
