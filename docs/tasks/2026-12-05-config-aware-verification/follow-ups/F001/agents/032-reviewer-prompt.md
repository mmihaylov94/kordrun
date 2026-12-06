# D032: code reviewer (resume): independent review of follow-up F001

Follow-up F001 on PR #7 fixes three findings raised after your D026 review. Read:
- the request at follow-ups/F001/prompt.md;
- follow-ups/F001/plan.md;
- the reproductions in follow-ups/F001/evidence/001-reproductions.md and 002-new-tests-against-pre-fix-code.md;
- the reports in follow-ups/F001/agents/027 (A, R-3), 028 (B, R-1/R-2 with its deviations),
  029/030 (tests) and 031 (docs).

Snapshot: follow-ups/F001/evidence/003-content.json (c68ca5ab…). Changed since your D026 snapshot (e24cddfd…, plus
the K-8 commit that followed):
- code: `tools/workflow/ci-readiness.mjs`, `tools/workflow/command-render.mjs`;
- skill: `plugin/skills/ci/SKILL.md`;
- tests: `tests/ci-readiness.test.mjs`, `tests/ci-fixtures.mjs`, `tests/command-render.test.mjs`,
  `tests/shell-probe.test.mjs`;
- docs: the contract, VALIDATION_CASES, CONFIG_LOADER, USER_WORKFLOWS, roadmap.

Review against the request's acceptance:
1. **R-1:**
   - A wrong-provider same-name result never satisfies a provider-bound requirement, from rulesets
     and legacy (branch and admin) alike.
   - Missing or inaccessible provider evidence is explicitly non-ready.
   - Unrestricted requirements keep the old semantics.
   - The evaluator stays pure (no networking).
   - The new observation goes through the shell workflow in the CI skill.
   - Judge B's deviations 1 and 2.
2. **R-2:**
   - Every normalized workflow result has an explicit disposition, and nothing unknown can reach ready.
   - Skipped or neutral needs a justified exclusion and never satisfies an unmet required check.
   - Empty `expected_checks` is not rejected categorically, and legitimate cases still work.
   - Judge B's deviation 3: an excluded workflow's expected checks are still reported missing.
3. **R-3:**
   - The Git Bash prefix preserves literal argv.
   - It is per-command, not global.
   - cwd, batch, `extra_args`, loader validation and exit status are unaffected.
   - The child-process inheritance is acceptable and documented.
   - Look for a case that should have been rejected.
4. **Tests are meaningful:** exact received arguments, and no accepted conversion.
5. **Docs match the code.** The docs updater flagged its own uncertainties in its report: the
   mismatch wording, the "never satisfies" inference, and the missing Q-IDs. Check those against the
   code.

The local Windows full check and a WSL Linux full check of this content are running now; I will send
the results. Report blockers, majors and minors with evidence and fixes, or state the gate can close
pending those results. Budget: about 35 tool calls.
