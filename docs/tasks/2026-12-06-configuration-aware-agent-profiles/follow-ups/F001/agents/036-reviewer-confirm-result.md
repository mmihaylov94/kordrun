## F001 repair round 2 (W-reviewer, snapshot 85c12e17…, read-only)

**Verdict:** n1 is fixed, and no blocker or major issue remains. **I am closing the F001 review gate** on your full-check results. I did not run any checks myself.

1. **n1 is resolved.** All three strings in `tools/workflow/audit-report.mjs` now say "used by several dispatches or by a resume": the section paragraph (:309), the shared-table intro (:336) and `SHARED_NOTE` (:585). This matches `plugin/docs/AUDIT.md:310`.
2. **D-41 is accepted.** A lone resume with no row keeps its all-null shared entry. That is a cosmetic choice and attributes no telemetry wrongly.
3. **Gate basis:**
   - Round 1 (3c7715b3) passed: exit 0, 1080 tests, 1061 pass, 0 fail, 19 skipped.
   - Final snapshot (85c12e17) passed the same way: exit 0, 1080 tests, 1061 pass, 0 fail, 19 skipped, about 910 s, with content unchanged before and after.
   - Only `audit-report.mjs` changed since round 1, and only in those three strings.

The review gate does not cover the remaining delivery steps:
- the refreshed telemetry report;
- the numbered F001 outcome;
- the PR description update;
- the push without force;
- the required Linux and Windows CI checks on the final head;
- the head recheck before the PR is marked ready.

The outcome should keep fixture coverage separate from live observations. The D-39 `dispatch-profile` limitation should appear among the remaining limits.
