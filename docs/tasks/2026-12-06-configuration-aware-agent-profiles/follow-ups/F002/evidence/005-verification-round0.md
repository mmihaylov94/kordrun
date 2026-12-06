# F002 verification, round 0 (snapshot a2c97228…)

- **Snapshot:** `a2c97228468672d317961b404bfe7907542471703e63ad5594c67259635e91eb` (`003-content.json`).
- **Scoped, after the fix** (`002-scoped-after-fix.log`): profile-report, profile-record, outcome-record and
  agent-audit: 123 tests, 123 pass, 0 fail.
- **Full `npm run check`, run alone** (`004-full-check.log`), 2026-12-06T10:42:28Z to 10:55:48Z: exit 0;
  1089 tests, 1070 pass, 0 fail, 19 skipped (platform-gated, as in earlier rounds).
- **Content after the run:** `fingerprint --compare 003-content.json` reported unchanged (exit 0), so the result
  applies to this snapshot.
- **Review (D039):** no blocker or major finding; two minor findings (f1, f2) accepted as D-47 and D-48 and handled in
  repair round 1. The round 1 edits change test and doc content, so this snapshot is not the delivery snapshot; the
  full check is repeated on the repaired content.
