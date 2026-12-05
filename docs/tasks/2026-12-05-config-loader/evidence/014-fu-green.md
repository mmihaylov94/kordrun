# Follow-up GREEN evidence (focused, after the fixes)

- Runner: test writer D023 (designated sole runner); raw output [014-fu-green.log](014-fu-green.log), copied verbatim
  from `.kordrun/fu-green-2.log`. Earlier implementer run (1 failure, test-input defect C-16):
  [013-fu-implementer-run.log](013-fu-implementer-run.log).
- Command: `node --test tests/config-loader.test.mjs`, cwd repository root, Windows 11, Node v26.13.1.
- Totals: tests 380, pass 378, fail 0, skipped 2 (pre-existing P-10 file symlink and F-4 symlink loop, `EPERM`).
- Content at the run (sha256, taken by the coordinator after the run with no intervening writes, equal to the
  reviewed manifest [015-review-content.json](015-review-content.json)):
  - `tools/workflow/config-loader.mjs` `d6812b0cf96497a5c3b10bc24f6284aea100c4626556cdf8a64aa4a150ce6f55`
  - `tests/config-loader.test.mjs` `eae7ed594a00327100263864fef7d40361b45656648251346ea145af5238cd92`
  - `tests/config-fixtures.mjs` `0494d1024ce5f47ea2c00cdc75e1a9782488323309372374428952a7c21b7a72` (unchanged)
- RED/GREEN test-file delta (review R-1): between RED ([012](012-fu-red.md), tests `f562cbc6…`) and GREEN, decision
  C-16 replaced one new-mode FU-AC-8 input `origin/bad..ref` with `origin/feat.`. That replaced case was not run
  alone against the old loader. It fails before the fix by reasoning from the unchanged old code: the old
  `BRANCH_PATTERN` accepts `origin/feat.` and the old loader never asked git about `base_ref`, so it returned
  `ok:true`. The test as a whole failed in the RED run.
