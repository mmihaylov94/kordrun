# D024 — resume W-tests as the sole check runner (snapshot S2)

Writes are frozen again. Snapshot S2 manifest: `evidence/003-content-manifest-s2.json`, fingerprint
`f69eedcf460ea68f500956f70dd02b380312ac937d5f6013da3e7eb19bcc4896`. Changed since S1 (fingerprint compare): repair
round 1 code and tests plus the applied docs (AGENTS/CLAUDE/README, docs/*, plugin/docs/*, plugin/skills/*). Do not
edit any file except the evidence file(s) below.

Same procedure as D014 (agents/014-check-runner-prompt.md), with the S2 manifest:
1. Fingerprint compare before (expect exit 0).
2. `npm run check` once, timed, output to `.kordrun/scratch/s2-check.log`.
3. Fingerprint compare after.
4. **Only if** AC-13 in `tests/kordrun-recovery.test.mjs` fails again: run `node --test tests/kordrun-recovery.test.mjs`
   alone once on the same snapshot (timed). If that standalone run also fails, compare with the base: create a
   detached worktree of `origin/main` under the ignored scratch folder (`git worktree add --detach
   .kordrun/scratch/base-wt origin/main`), run the same single file there once, record the result, then remove that
   worktree with `git worktree remove .kordrun/scratch/base-wt` (only that path). Do not change or retry anything else.
5. Save `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/004-checks-s2.md` once (never edit after
   creating; if you find an error, add a new `005-…` correction file instead) with the same content as 002 plus the
   step 4 results if any, and the subtests of `tests/verification-dayflow-shape.test.mjs`.

Report the facts briefly; failures are reported, never fixed.
