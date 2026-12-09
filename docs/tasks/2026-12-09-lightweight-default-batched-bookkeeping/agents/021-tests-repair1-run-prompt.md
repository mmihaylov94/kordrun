# Test writer resume (D021, W-tests, resume): run the repair tests

Implementer B finished repair round 1: agents/018-impl-b-repair1-result.md (codes, state.json fields, new exports
processAlive/ghParameterProblems, injected deps). Fix your M2 test: the config loader rejects an invalid
/repository/default_branch at runtime start, so reach gh-parameter-invalid another way (call ciWaitMain directly
with injected deps and a slug/branch only the gh checks reject, e.g. a branch with a `..` segment that the config
loader accepts, or an injected delivery context). Then run node --test tests/verify-run.test.mjs
tests/ci-wait.test.mjs and report counts, any failure with evidence (do not weaken assertions), and whether the
live-orphan test passes on this machine.
