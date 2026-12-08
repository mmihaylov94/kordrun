# D029 — resume W-tests as the sole check runner (snapshot S3)

Writes are frozen. Snapshot S3 manifest: `evidence/006-content-manifest-s3.json`, fingerprint
`6dbc6934a7c66953e0c2a9695f2866904776f288d277f40c9e678b00ab9b0ac9`. Changed since S2 (fingerprint compare):
docs/USER_WORKFLOWS.md, plugin/docs/AUDIT.md, plugin/skills/test/SKILL.md, tests/device-scope.test.mjs,
tests/verification-dayflow-shape.test.mjs, tests/verification-v2-fixtures.mjs, tools/workflow/device-scope.mjs.
Do not edit any file except the evidence file(s) below.

Same procedure as D024 (agents/024-check-runner-s2-prompt.md), with the S3 manifest:
1. Fingerprint compare before (expect exit 0, unchanged).
2. `npm run check` once, timed, output to `.kordrun/scratch/s3-check.log`.
3. Fingerprint compare after.
4. **Only if** a test in `tests/kordrun-recovery.test.mjs` (or another step 7 collector process test) fails: run that
   single file alone once on the same snapshot (timed) and record the result; no retries, no base comparison unless
   the standalone run also fails (then as in D024 step 4).
5. Save `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/007-checks-s3.md` once (never edit after
   creating; corrections go into a new `008-…` file) with the same content as 004 (command, cwd, environment, times,
   totals, failures with assertion text, fingerprint before/after) plus step 4 results if any, and the subtests and
   timings of `tests/verification-dayflow-shape.test.mjs` (include the per-row route counts it asserts if they appear
   in the output). Print each standalone test line unindented-agnostic this time.

Report the facts briefly; failures are reported, never fixed.
