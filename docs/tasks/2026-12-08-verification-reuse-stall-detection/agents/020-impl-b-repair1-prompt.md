# D020 — resume W-impl-b: repair round 1

Review: `agents/018-reviewer-result.md`; dispositions: `plan/007-review-dispositions-r1.md`. Your item:

- **Minor 4** (`plugin-runtime.mjs` progress live view with `--now`): evaluate pending work at `--now`, i.e. from
  records with `recorded_at <= now` (use your `taskProgressContext` on the filtered records or its time-aware
  variant), so a `--now` before a later outcome record is not reported `idle`. Observations are already filtered.

Owned files as before. The test writer adds a test in parallel; do not edit tests. Run `node --check` and at most one
`node --test tests/progress-runtime.test.mjs tests/progress-classifier.test.mjs` at the end; no full suite. Report the
change, commands and results.
