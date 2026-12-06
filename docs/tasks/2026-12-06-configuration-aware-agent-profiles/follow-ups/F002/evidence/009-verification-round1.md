# F002 verification, repair round 1 (snapshot 8e9cad55…, the delivery content)

- **Snapshot:** `8e9cad55ea850c074e5c65f7ad51c6a63aa80a1dbfea0a7b38a70f9a064b641c` (`007-content.json`).
- **Scoped run after repair round 1** (`006-scoped-repair1.log`): profile-report, profile-record, outcome-record and
  agent-audit gave 124 tests, 124 pass, 0 fail.
- **Full `npm run check`, run alone** (`008-full-check.log`), 2026-12-06T11:05:38Z to 11:25:26Z: exit 0; 1090 tests,
  1071 pass, 0 fail, 19 skipped (platform-gated, as in earlier rounds). This is one test more than round 0, the new
  F002 (f).
- **Content after the run:** `fingerprint --compare 007-content.json` reported unchanged (exit 0).
- **Recheck (D042):** f1 and f2 are resolved, with no new finding. The cosmetic wrap note is D-49.
- **Coverage is fixture-only.** No live automatic continuation was reproduced in this follow-up. The behaviour is
  pinned by the report-path tests (a) to (e) and the direct `dispatchProfiles` test (f).
