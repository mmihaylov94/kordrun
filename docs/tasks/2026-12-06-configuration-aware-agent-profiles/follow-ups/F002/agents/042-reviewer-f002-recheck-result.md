## F002 repair round 1 recheck (W-reviewer, snapshot 8e9cad55…, read-only)

**Verdict:** f1 and f2 are resolved. The new test is meaningful and weakens nothing, and the AUDIT.md sentence is accurate. There is no blocker, major or minor finding, only one cosmetic note. The gate stays open until you send the full `npm run check` result for 8e9cad55. I did not run any checks.

1. **f1, resolved.** `tests/profile-report.test.mjs:967` now asserts `lifecycle_activations` is exactly null, as D-45 requires.
2. **f2, resolved.**
   - **Test F002 (f)** (`tests/profile-report.test.mjs:1061-1100`) calls `dispatchProfiles` directly. It uses real recorder records for one `new` dispatch, a windowed row showing 1 activation and 3 requests, and two distinct starts in `lifecycleEvents`. It would catch the regressions you asked about:
     - If the count ignored `lifecycleEvents`, the wide case would give 1 instead of the expected 2 and `shared_runtime` (:1079-1080).
     - If the count were a constant or always shared, the narrow case would no longer give `dispatch` with 1 activation (:1091-1092).
     - It also checks that the default falls back to the windowed events (:1096), that a start with the same `event_id` counts once and that another session's start is not counted (:1098-1099), and that the request count appears once in the shared entry (:1085-1086).
   - **Nothing is weakened:** existing tests (a) to (e) are unchanged.
   - **AUDIT.md sentence** (`plugin/docs/AUDIT.md:319-321`): it states that in a follow-up export an activation outside the window, with no local raw events, cannot be counted and the dispatch may stay attributable. This matches the code (`audit-report.mjs:657-660` with windowed rows) and makes no live claim.
3. **`tools/workflow/audit-report.mjs` is unchanged since a2c97228.** Its sha256 is `a71aee05…770180` in both `follow-ups/F002/evidence/003-content.json:495` and `007-content.json:495`.
4. **Round 0 is noted:** a2c97228 passed with exit 0, 1089 tests, 1070 pass, 0 fail, 19 skipped.

**Cosmetic note:** `plugin/docs/AUDIT.md:322-323` has a broken line wrap ("A dispatch with no lifecycle" ends one line and "evidence …" starts the next). No behaviour is affected.

**Not verified:** the 040 and 041 result files, the 006 scoped-run log, and the full check on 8e9cad55.
