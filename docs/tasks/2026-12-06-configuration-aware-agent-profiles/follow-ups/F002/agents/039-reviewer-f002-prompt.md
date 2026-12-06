Resume as W-reviewer, read-only, to independently review follow-up F002 of the same task. Do not edit files or run checks.

**Read:**
- the request: `docs/tasks/2026-12-06-configuration-aware-agent-profiles/follow-ups/F002/prompt.md`;
- the plan: `follow-ups/F002/plan.md` (G1);
- the decisions: `follow-ups/F002/decisions.md` (D-42 to D-46);
- the results: `follow-ups/F002/agents/037-*-result.md` and `038-*-result.md`;
- the background: the parent's `evidence/002-live-turn-cap-addendum.md`, O6.

**Diff under review** (against HEAD `54aecc2`):
- `tools/workflow/audit-report.mjs` (W-impl-b);
- `plugin/docs/AUDIT.md` (W-impl-b);
- `tests/profile-report.test.mjs` (W-tests; F002 (a)–(e));
- by the coordinator, one sentence each in `docs/WORKFLOW_CONFIG_CONTRACT.md` §15 (the Report bullet), `docs/USER_WORKFLOWS.md` and `docs/WORKFLOW_PLATFORM_ROADMAP.md:58`.

**Evidence:**
- **Reproduction** on unchanged production code (`follow-ups/F002/evidence/001-reproduction.log`): `node --test tests/profile-report.test.mjs` gave 40 tests, 31 pass, 9 fail, and every failure is an F002 test. In case (a), D001 showed the continuation's model and effort and 3 requests as its own.
- **After the fix** (coordinator, `evidence/002-scoped-after-fix.log`): profile-report, profile-record, outcome-record and agent-audit gave 123 tests, 123 pass.
- **Frozen snapshot** `a2c97228468672d317961b404bfe7907542471703e63ad5594c67259635e91eb` (`evidence/003-content.json`). The full `npm run check` is running now; I will send you the result.

**Check:**
1. **The rule.** Several task-wide activations make a runtime ID shared even with one dispatch. Dispatch-level observed values, requests and comparisons are unknown. Nothing is assigned by timing, and no dispatch record is created.
2. **Hook-sent values** from the original Agent call stay visible (D-44).
3. **Follow-up windows.** Activations are counted from unwindowed events and the original bindings, while request counts stay windowed and are counted once. Comment on W-impl-b's stated limitation for preserved sessions.
4. **Activation counting.**
   - Deduplication by `event_id`. Note that the collector assigns a new random `event_id` when it saves an event, so a SubagentStart delivered twice would count as two. I consider this conservative, because it leads to unknown rather than wrong attribution. Confirm or dispute.
   - Rows' `activations` summed per agent ID.
   - Null when there is no evidence, and the D-45 note.
5. **No regression** in F001 behavior (resumes, several dispatches, not_joined, D-31, replacement IDs), CSV, `--all`, `--saved` or gating.
6. **Tests.** They are fail-first and go through the normal report path in JSON and Markdown. The shared request count appears once. Single-activation and resume coverage is kept. Comment on the case (d) limitation: it uses a resume recorded in the round.
7. **Docs.** They match the code and make no live claim.

**Return:**
- findings by severity, with `file:line`;
- a verdict;
- the gate kept open until you receive the full-check result.
