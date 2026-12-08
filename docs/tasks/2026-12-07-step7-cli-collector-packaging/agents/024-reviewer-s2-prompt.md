# D024: W-reviewer (resume), targeted re-review of S2

You reviewed S1 (commit 096eac8) in D013 and D015. Your findings were dispositioned in decisions/005; decision 006 was
added after the S1 check. Repair round 1 is now committed as 52559bf (snapshot S2). Review the diff
`git diff 096eac8 52559bf`, read-only.

Read these task-audit files:
- decisions/005-review-dispositions-round1.md and decisions/006-shared-label-compatibility.md
- agents/016-impl-release-repair1-result.md, agents/017-impl-collector-repair1-result.md and
  agents/021-impl-collector-stop-race-result.md, the product changes
- agents/022-tests-repair1-finish-report.md, the test changes and the last targeted runs
- evidence/004-check-win-s1.md and evidence/005-tests-hold-report.md

## What to check

1. **Fixes.** For each of your findings (MA1-MA5, m1-m10) and decision 006: is it fixed as dispositioned? Answer
   closed, partly closed or not closed, with evidence as file:line.
2. **New defects in the repair diff.** Look especially at:
   - The MA1 restore wrapping and `verifyPreviousCollector`. Can any path still leave the collector stopped or disabled
     with exit 1 or exit 0?
   - The MA2 overlap guards, for false refusals and for gaps.
   - The `waitHealthy` final probe and the `status` retry (D021). Can a genuinely failed candidate now pass, or a
     restore be skipped?
   - The decision 006 change in `changedSources` and `sameSources`.
   - The `:release-identity` entry in `release_hash` (I1 notes a re-hashed manifest passes without an expected hash).
     Is the documented trust anchor, the CI hash plus `check --release-hash`, sufficient?
3. **Test quality** of tests/kordrun-repair.test.mjs, tests/kordrun-stall.test.mjs and the fixture changes: live
   supervisor guard, prebuild, build cache. Look for assertions weakened to pass. Note the MA1 marker test that accepts
   exit 5 or 6.

The full `npm run check` on S2 is running now on Windows and WSL. I will send you the results; do not close the gate on
check evidence before you have them.

Return the findings ranked by severity:
- Blocker, major or minor.
- Evidence and a concrete failure scenario.
- The closure table for the S1 findings.
