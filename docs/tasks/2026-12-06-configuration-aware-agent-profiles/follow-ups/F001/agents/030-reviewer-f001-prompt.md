Resume as W-reviewer, read-only, to independently review follow-up F001 of the same task. Do not edit files or run checks.

**Read:**
- the request: `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F001/prompt.md`;
- the plan: `follow-ups/F001/plan.md`;
- the decisions: `follow-ups/F001/decisions.md` (D-29 to D-34);
- the worker results: `follow-ups/F001/agents/026-*`, `027-*`, `028-*` and `029-*` (result files).

**Reproduction before the fixes:**
- `follow-ups/F001/evidence/001-reproduction.log`: the coordinator rerun on unchanged production code. 62 tests, 49 pass, 13 fail, and every failure is a new F001 test.

**Diff under review** (`git diff` against HEAD `793c6ae`):
- `tools/workflow/task-record.mjs`: F1, by W-impl-a.
- `tools/workflow/audit-report.mjs`: F2, by W-impl-b.
- `plugin/docs/AUDIT.md`: by W-impl-b.
- `tests/profile-record.test.mjs` and `tests/profile-report.test.mjs`: by W-tests.
- By the coordinator: one sentence each in `docs/WORKFLOW_CONFIG_CONTRACT.md` §15 (the Report bullet plus a new "Replacement identity" bullet), `docs/USER_WORKFLOWS.md` (Audit and telemetry) and `docs/WORKFLOW_PLATFORM_ROADMAP.md:58`.

**Frozen snapshot:**
- Fingerprint `5989fca3983007fa04f300894579ee7c11041e0b346d41cde5513db396e4ed9f` (`follow-ups/F001/evidence/003-content.json`).
- The full `npm run check` is running now. I will send you its actual result before you close the gate.

**Scoped results so far** (W-tests, `evidence/002-scoped-after-fix.log`):
- profile-record plus profile-report: 62 tests, 62 pass.
- outcome-record, agent-audit and workflow: 101 tests, 99 pass, 2 skipped.

**Check:**
1. **F1.**
   - The rejection happens before anything is written, for new events only.
   - Retired IDs accumulate across replacements.
   - A corrected result and later resumes work.
   - Historical stored records of the old shape stay readable.
   - No regression in configured or unconfigured recording, `dispatch-profile` interplay or follow-up reuse rules.
   - Comment on W-impl-a's stated limitations: the check covers any dispatch's result, not only replacements; a result may repeat the current ID; and `dispatch-profile` ignores the list.
2. **F2.**
   - Attribution counts sharing across the whole task, in any export scope.
   - Shared and unjoined values are null in the JSON and "unknown" in the Markdown.
   - The shared values appear once, and requests are not double-counted.
   - Hook-sent values follow D-31.
   - Configured, to-send, installed and hook-confirmed values stay distinct.
   - Gating, CSV, `--all` and `--saved` are unchanged.
   - No timing-based attribution.
3. **Tests.** The regressions really exercise the normal recorder after a real config change, and the JSON and Markdown views. The six updated assertions were not weakened.
4. **Docs.** They match the code and do not claim live observation.
5. **Anything else** the request requires that is missing.

**Return:**
- findings by severity (blocker, major, minor), each with `file:line` evidence;
- a verdict;
- the gate kept open until you receive the full-check result.
