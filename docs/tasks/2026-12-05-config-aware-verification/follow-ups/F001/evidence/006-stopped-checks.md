# Stopped full checks on snapshot 003 (superseded, not reused)

- Two runs were stopped by the coordinator after review D032, because repair round 1 changes the
  content:
  - The local `npm run check` (log: [004-full-check.log](004-full-check.log), partial, 886 lines).
  - The WSL Linux check ([005-wsl-linux-check.log](005-wsl-linux-check.log), empty: it was stopped
    before it printed anything).
- **What the partial local log shows before the stop:** these top-level tests were marked failed.
  The spec reporter prints failure details only at the end of the run, so none were printed:
  - Q-05 and F7 (configured ci-readiness, both pre-existing);
  - `F001/R-1` and `F001/R-2`;
  - RT-07 and its subtests "invalid target", "tasks.root moved" and "bug prefix changed" (config
    runtime, pre-existing).
- **Rerun:** on the unchanged snapshot (`fingerprint --compare`: unchanged),
  `node --test tests/ci-readiness.test.mjs` run alone passed: 85 tests, 85 pass, 0 fail.
- **Interpretation (inferred, not established):** the failures look environmental. Pre-existing
  tests unrelated to F001 failed too. This was the only run that overlapped a WSL clone of the
  checkout and a reviewer reading it. The cause is not established.
- **Next step:** after the repair, the full check runs on its own, with nothing else running. Any
  failure there is investigated with its details.
