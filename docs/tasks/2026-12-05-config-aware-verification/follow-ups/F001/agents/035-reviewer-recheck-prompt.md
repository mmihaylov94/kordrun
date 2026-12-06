Targeted re-review of F001 repair round 1 (round 1 of 2), after your review D032. It is read-only; run nothing.

Your D032 dispositions (follow-ups/F001/decisions.md):
- m-1, m-2, m-3 and m-4: fix.
- m-5: limitation.
- m-6: noted.

What changed since D032, on snapshot follow-ups/F001/evidence/007-content.json:

- **m-1, in `tools/workflow/ci-readiness.mjs` and `plugin/skills/ci/SKILL.md` (D033, implementer B):**
  - An inventory workflow with `applicable: false` needs a non-empty `note`. Otherwise the result is exit 2 `bundle-inventory`.
  - Runs of non-applicable or uninventoried workflows are listed in `inventory.other_runs` with a `not-applicable` or `uninventoried` disposition. They add no reasons, and checks are still enforced by name.
- **m-2:**
  - The `check-provider-mismatch` message reads "no run from provider P on the head; same-name results from other or unattributed providers do not satisfy it".
  - `checks[].providers` gains `unattributed`: same-name rollup CheckRuns that `check_runs` does not attribute to an app, or all of them when it is unreadable or absent.
- **Tests (D034, test writer):**
  - In `tests/ci-readiness.test.mjs`: "F001/m-1" (two tests) and "F001/m-2".
  - In `tests/shell-probe.test.mjs`: "F001/R-3 m-4", a `.cmd` batch target receiving path-like values literally, and the MSYS variables being unset again in the same bash session.
  - One existing fixture gained a note.
- **Coordinator prose:**
  - `docs/WORKFLOW_CONFIG_CONTRACT.md` §15 has the reworded provider-identity bullet and the workflow-dispositions bullet (note requirement, `other_runs`).
  - `docs/workflow-config/VALIDATION_CASES.md` §18 F001 rows now cite Q-03a, Q-03b, Q-10 and Q-08, Q-09, Q-11, and the m-1/m-2 test names.

Check results on snapshot 007, observed by the coordinator:
- Local Windows full check (`npm run check`, run alone): 972 tests, 953 pass, 0 fail, 19 skipped, exit 0 (follow-ups/F001/evidence/008-full-check.log). `fingerprint --compare` against snapshot 007 afterwards: unchanged.
- WSL Linux full check: running on a clone of the branch plus the working-tree files, not in this checkout. The coordinator will report its result to you separately, and the gate closes only with both.

Please verify:
- that m-1 to m-4 are resolved as dispositioned;
- that the changes introduce no regression in R-1, R-2 or R-3 behaviour;
- that the docs describe the code as it is, without claiming anything the code does not do.

Report blockers and majors with file:line evidence. Keep what you observed separate from what you inferred. If nothing blocks, say the gate can close.
