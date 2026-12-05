# D011 — test writer (resume) — integration fixes before the stable snapshot

Writers A and B have joined. Three bounded items, then report:

1. K-4 (decisions.md): add the four new runtime modules ('command-render.mjs', 'verification.mjs',
   'delivery.mjs', 'ci-readiness.mjs') to the hardcoded runtime-file list in the existing
   `tests/plugin.test.mjs` CRLF identity test (~lines 56-61). That single list change is the only
   edit allowed in an existing test file.
2. Runtime budget: `tests/verification.test.mjs` takes ~6 minutes locally; the whole hosted Windows
   job (npm run check) has a 15-minute limit and previously took ~4.5 minutes. Bring
   verification.test.mjs under ~90 seconds locally without losing coverage: e.g. test leak forms
   and validation matrices through the exported pure functions (`leakPointers`,
   `evidenceShapeDiagnostics`, `validateDecisions`, `computeSelection`) on one prepared fixture, keep
   a small number of CLI end-to-end cases per exit code, share repositories across tests where
   isolation allows. Never weaken assertions. Report before/after timings.
3. Add the uncovered case: an earlier same-branch task whose latest delivery record lacks
   `open_items` (older format) appears in `listBranchTasks`/carried gates as reported by the
   runtime (assert what the runtime actually returns, and report if it is unreconciled-without-gate).

Run only `node --test tests/plugin.test.mjs tests/verification.test.mjs tests/ci-readiness.test.mjs`
(and timing). Do not run `npm run check`. Report changes, timings and results.
