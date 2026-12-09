# D024 result (W-tests as sole check runner, completed)

Exact final report returned by the check runner, copied from its completion notification (an interim notification
preceded it). Reported usage: 10 tool uses in this run, 1495267 ms, 273847 subagent tokens.

---

# D024 report: `npm run check` on S2 failed with one test failure

`npm run check` exited 1 on S2, again from a single failure in the AC-13 crash-recovery tests. The same file passed 17 of 17 when run alone.

## Check run
- **Snapshot:** the fingerprint compare against `evidence/003-content-manifest-s2.json` gave exit 0 and unchanged before, after the check, and after the standalone run. The fingerprint stayed `f69eedcf460ea68f500956f70dd02b380312ac937d5f6013da3e7eb19bcc4896`, so the evidence is valid for S2.
- **Environment:** win32, Node v26.13.1.
- **Timing:** 2026-12-08T21:44:59Z to 22:07:29Z, 1350 s.
- **Validate step:** "Workflow definitions and required files are valid." It exited 0.
- **Test step (52 files):** 1900 tests, 8 suites, 1851 pass, 1 fail, 0 cancelled, 48 skipped, 0 todo, 1346631 ms.

## The failure
- The failing test is "AC-13: an update that dies after collector-started is finished by kordrun recover…" in `tests/kordrun-recovery.test.mjs`, at line 101.
- The assertion expected `kordrun status` to exit 0 after the recovery and got 4. The printed result showed `ok: false`, collector `stopped`, `healthy: false` and no warnings.
- This is the same assertion and symptom as S1, but a different sub-case. S1 failed "after app-renamed" (a restore). S2 failed "after collector-started" (a finish).
- The other seven AC-13 update tests passed. No other test failed.

## Step 4: standalone run
- `node --test tests/kordrun-recovery.test.mjs` run once on the same snapshot: exit 0, 17 tests, 17 pass, 0 fail, 0 skipped. It took 89 s wall clock (node reported 84948 ms).
- Both sub-cases that failed in the full runs passed.
- Because the standalone run passed, I did not do the base-worktree comparison, as the procedure says.
- The test failed in two full runs, in different sub-cases, and passed alone. The evidence does not show why. I did not diagnose or retry it.

## My new tests
`tests/verification-dayflow-shape.test.mjs` passed (the AC17 comparison with 7 subtests, plus the self-contained check). All 26 `tests/progress-classifier.test.mjs` tests passed. The rest of the suite passed apart from the one failure above.

## Files
- `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/004-checks-s2.md` (created once). It has the S1 content plus the step 4 results.
- `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/005-checks-s2-correction.md`. In 004 the standalone AC-13 test lines came out as an empty code block, because my script matched only unindented lines. I did not edit 004. The correction file lists those 13 lines, and the facts in 004 are unchanged.
- Logs and helper scripts are in the ignored `.kordrun/scratch` folder (`s2-check.log` and `s2-recovery.log` among them). I edited no other tracked file.
