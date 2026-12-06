Resume as W-reviewer, read-only, to re-review F001 repair round 1. Do not edit files or run checks.

**Dispositions of your findings** (`follow-ups/F001/decisions.md`, D-35 to D-39):
- **m1 (D-35), accepted:** `enforceRuntimeIdentity` now checks every non-`new` dispatch (`task-record.mjs:454-473`). See agents/031.
- **m2 (D-36), accepted:** a resume is never `dispatch`. A shared entry is emitted for any runtime ID used by several dispatches or by any resume. See agents/032.
  - W-impl-b deviated from the brief in one case: a resume whose ID is also used by other dispatches stays `shared_runtime` even when the export has no row for it. A lone resume with no row is `not_joined`. I accept this, because it is consistent with D-36 and with test (e).
- **m3 (D-37), accepted in part:** a non-resume dispatch with no runtime ID now has null sent values and `unknown (no attributable telemetry)`. A runtime ID with no row keeps "not observed". A resume keeps "nothing sent", and AUDIT.md documents this as a property of the mechanism.
- **m4 (D-38), accepted in part:** the sentence was already at `AUDIT.md:54-55`. It now also covers resumes and states that the rule applies to configured and unconfigured tasks.
- **Optional `dispatch-profile` hardening (D-39):** not taken. Out of scope; listed as a limitation.

**New tests:** agents/033. `F001 R1 m1` in profile-record; `F001 R1 m2` and two `F001 R1 m3` tests in profile-report; F2 (g) split into two cases.

**Actual results:**
- **Round 0, snapshot 5989fca3:** `npm run check` FAILED, exit 1. 1074 tests, 1053 pass, 2 fail, 19 skipped, about 1236 s.
  - Both failures are subprocess timeouts, in `package.test.mjs` (npm pack, 60 s limit) and the installed-launcher test in `plugin.test.mjs`.
  - In isolated reruns on the same snapshot, both passed. The package test took 7.7 s through `npm exec`. Evidence: `evidence/006-verification-round0.md` and `005-timeout-rerun.log`.
- **Repair round 1 scoped run** (coordinator, all writers joined): `node --test tests/profile-record.test.mjs tests/profile-report.test.mjs` gave 68 tests, 68 pass, 0 fail (`evidence/007-scoped-repair1.log`).
- **Snapshot 3c7715b364980982a67e99a56d062b30353b4dd7051730e3b8f546c6cb2e0488** (`evidence/008-content.json`) changes these files from 5989fca3:
  - `plugin/docs/AUDIT.md`
  - the two profile test files
  - `audit-report.mjs`
  - `task-record.mjs`
- The full `npm run check` on 3c7715b3 is running now. I will send you its result.

**Please:**
1. Confirm that m1 to m4 are resolved in the files.
2. Check the new tests and the W-impl-b deviation.
3. Report any new finding by severity, with `file:line`.
4. Keep the gate open until I give you the round-1 full-check result.
