# D031: W-reviewer (resume), final affected review of S3

You reviewed S2 (commit 52559bf) in D024 and D025. Your findings were dispositioned in decisions/007, which now has
three addenda. Repair round 2, the last one the protocol allows, is committed as 0d6df93 (snapshot S3, fingerprint
`9cf6f556a7e19733362ea542405e449f2a7d756ce4349044c0c124515bc40055`). Review the diff
`git diff 52559bf 0d6df93 -- . ':!docs/tasks'`, read-only.

Read these task-audit files:
- decisions/007-review-dispositions-round2.md, including its addenda
- agents/026-impl-collector-repair2-result.md and agents/029-impl-collector-marker-result.md, the product changes
- agents/027-tests-repair2-result.md and agents/030-tests-repair2-run-result.md, the test changes and the run
- agents/028-docs-repair2-result.md, the docs changes
- evidence/007-check-s2.md

## What to check

1. **Closure.** For B1, n1-n6, D1-D6, the Linux exit 7 test, the test pinning, the `--ignore-scripts` addendum and the
   S2 check failures: closed, partly closed or not closed, with evidence as file:line.
2. **New defects in the round 2 diff.** Look especially at:
   - The B1 `overlapRefusals` and `installOverlap` rules: is the default layout (`<home>/collector`, `<home>/agent-audit`)
     accepted, and is every overlap that could let `remove` or a release prune delete the home, the store or the
     releases still refused?
   - The `marker-not-file` refusal (exit 1, nothing changed) in every preflight, and whether anything is changed before it.
   - The n2 change in `ensureCollectorRunning` (enabling its own disabled task) and the n3 `install-failed` state.
3. **Items you did not review in D025:** m3 redaction in `main.mjs` (`redactResult`), the
   `collector-upgrade.test.mjs:211` tightening, build-cache keying and the live-supervisor guard, VALIDATION_CASES.md:422
   and CONFIG_LOADER.md:40.
4. **Docs accuracy** of the round 2 docs diff against the code, including that no live acceptance or hosted CI result
   is claimed.

No repair round remains. Rank what you find so I can report it honestly: blocker, major, minor or nit, each with
evidence and a concrete failure scenario. Say which ones would make delivery wrong, not only imperfect.

The full `npm run check` on S3 is running now on Windows and WSL. I will send you the results; do not close the gate on
check evidence before you have them. Keep your turns few: read the diff, not whole files, where you can.
