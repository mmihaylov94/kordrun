# D031 result (W-reviewer, gate decision, completed)

Exact final report copied from the completion notification. Reported usage: 5 tool uses, 39674 ms, 345979 subagent
tokens.

---

**Closed**, on condition that the local check is reported as not clean, C13 is stated as a limitation, and the hosted Linux and Windows required checks on the final PR head decide delivery. I don't reclassify a red local run as passing.

My reasons:

1. **All findings are resolved.** Every finding from my three review rounds (M1, M2, Minors 1–7, the nits, N1, N2) is fixed or documented, as recorded in my D025 and D030 verdicts. The only thing left is the nit about pinning the empty-review assertion to `device.shape`.
2. **The diff's own tests pass.** S3 fails one test of 1905, and all new and changed tests pass. That includes the Dayflow-shaped comparison and the progress classifier tests.
3. **The failure is outside this diff.** AC-13 is in `tests/kordrun-recovery.test.mjs` and the kordrun CLI and collector code, and none of it is on the changed-path lists for S1→S2→S3. I can't rule out an indirect effect through `scripts/plugin-package.mjs` by reading alone, but standalone runs on the same snapshot passed 17/17 (on S2 and S3). A content regression would fail there too.
4. **The same failure was already seen before this task.** The step 8 final outcome on `main` (`docs/tasks/2026-12-08-step8-permission-profiles/outcomes/001.md:45`) records an earlier AC-13 failure as a step 7 collector process test.

**Correction to C13's wording:** the failure isn't "intermittent" under the full suite. It failed in 3 of 3 full runs, in different sub-cases (app-renamed, collector-started, app-renamed), and passed every standalone run. That looks like a failure that depends on load or run order in the full suite, not on this change. The task record should say so plainly and not claim a clean local check. If the hosted checks also fail AC-13, the gate reopens and it needs investigation before merge.
