# D014 result (W-tests as sole check runner, completed)

Exact final report returned by the check runner, copied from its completion notification (an interim notification
preceded it while `npm run check` ran). Reported usage: 12 tool uses in this run, 1574762 ms, 183765 subagent tokens.

Coordinator note (not part of the report): the prompt required `evidence/002-checks-s1.md` to be created once and never
overwritten; the runner reports one count correction ("51" → "52 test files") immediately after creating it, before any
record referenced it. The file is used as saved after that correction; the deviation is disclosed here.

---

# D014 report: `npm run check` on S1 failed with 1 test failure

I ran `npm run check` once on S1, and it exited 1.

- **Snapshot:** the fingerprint compare against `evidence/001-content-manifest.json` returned exit 0 both before and after. The fingerprint stayed `b82452a9659a24b1c33f976c50aad435b90fe1f4a2d54c2724683c807e193d5e`, with no added, removed or changed files. A third compare after writing the evidence file also showed no change. The evidence is valid for S1.
- **Environment:** win32, Node v26.13.1.
- **Timing:** started 2026-12-08T21:05:33Z, ended 21:30:39Z, 1506 s elapsed.
- **Validate step:** "Workflow definitions and required files are valid." It exited 0.
- **Test step:** 1889 tests, 8 suites, 1840 pass, 1 fail, 0 cancelled, 48 skipped, 0 todo, duration 1502663 ms.

## The one failure
- The failing test is "AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind" (31004 ms). It sits in the "kordrun crash recovery" suite, in `tests/kordrun-recovery.test.mjs`, at line 101.
- The failed assertion expected `kordrun status` to exit 0 after the recovery, and got 4. Its printed result was `ok: false`, collector `stopped` and `healthy: false`, with the warning `cli-differs-from-active`. The CLI was 0.3.0-dev.1 and the active release 0.3.0-dev.0.
- The other seven AC-13 recovery tests in that suite passed.
- The failing test is not in any file I wrote or changed. It looks collector-timing dependent or environmental rather than caused by the new code, but I have no evidence for that. I did not retry or diagnose it further, as instructed.

## Evidence for my new tests
- **`tests/verification-dayflow-shape.test.mjs`:** all 9 pass. That is the 7 subtests plus the self-contained check, under the AC17 parent.
- **`tests/progress-classifier.test.mjs`:** all 26 pass.
- **Other new files and C9:** everything else I wrote ran in the same full run without failure. That includes `config-v2`, `verification-route`, `device-scope`, `progress-runtime` and the C9 cases in `ci-readiness`.

## Files and notes
- Evidence file created once: `docs/tasks/2026-12-08-verification-reuse-stall-detection/evidence/002-checks-s1.md`. It has no absolute paths. It holds the command, environment, times, exit status, summary lines, the failure with its first error lines, both compares, and the subtest outcomes of the two files.
- I corrected one count in that file right after creating it, from "51" to "52 test files", because I had miscounted. This was the only change to it.
- The full log is in the ignored scratch folder `.kordrun/scratch/s1-check.log`. I also left a few helper scripts and text files there (`s1-*`, `mk.cjs`, `w.cjs`, `cls.txt`, `day.txt`, `node.txt`).
- I edited no other tracked file.
