# D029 result (W-tests as sole check runner, snapshot S3, completed)

Exact final report copied from the completion notification (an interim "S3 check run is going" notification preceded
it). Reported usage: 8 tool uses, 1452634 ms, 312693 subagent tokens.

---

# D029 report: `npm run check` on S3 failed with one test failure

`npm run check` exited 1, with one failing test in the AC-13 crash-recovery suite. Run alone, the same file passed 17 of 17.

## Check run
- **Snapshot:** the fingerprint compare against `evidence/006-content-manifest-s3.json` gave exit 0 and unchanged before, after the check, and after the standalone run. The fingerprint stayed `6dbc6934a7c66953e0c2a9695f2866904776f288d277f40c9e678b00ab9b0ac9`, so the evidence is valid for S3.
- **Timing:** 2026-12-08T22:19:52Z to 22:41:50Z, 1318 s.
- **Validate step:** "Workflow definitions and required files are valid." It exited 0.
- **Test step (52 files):** 1905 tests, 8 suites, 1856 pass, 1 fail, 0 cancelled, 48 skipped, 0 todo, duration 1314019 ms.

## The failure
- The failing test is "AC-13: an update that dies after app-renamed is restored by kordrun recover…" in `tests/kordrun-recovery.test.mjs`, at line 101.
- The assertion expected `kordrun status` to exit 0 after the recovery and got 4. The printed result showed `ok: false`, collector `stopped`, `healthy: false`, and the warning `cli-differs-from-active`.
- The symptom matches S1 (the same sub-case, "after app-renamed") and S2 (a different sub-case, "after collector-started"). The other seven AC-13 update tests passed, and no other test failed.

## Step 4: standalone run
- `node --test tests/kordrun-recovery.test.mjs` run once on S3: exit 0, 17 tests, 17 pass, 0 fail, 0 skipped. It took 83 s wall clock (node reported 83439 ms).
- Because it passed, I did not do the base comparison.
- The test has now failed in three full runs and passed every time it ran alone. The evidence does not show why.

## My tests in this run
- `tests/verification-dayflow-shape.test.mjs` passed (the AC17 parent with 7 subtests, plus the self-contained check).
- All 26 `tests/progress-classifier.test.mjs` tests passed.
- The per-row route counts each Dayflow row asserts appear in the subtest titles in the output, and the evidence file lists them.

## Files
- Created `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/007-checks-s3.md` once. The standalone AC-13 lines in it are printed regardless of indentation this time, so no 008 correction file was needed.
- I edited no other tracked file. The logs and helper script are in the ignored `.kordrun/scratch` folder (`s3-check.log`, `s3-recovery.log`, `w3.cjs`).
