Planner resume: REVISION 3 (same worker W-planner; task 2026-12-06-configuration-aware-agent-profiles)

The critic's findings are agents/007-critic-result.md; dispositions D-07..D-14 are appended to
decisions.md (all accepted; D-11 chooses the "only when any dispatch carries profile_evidence"
variant; D-14 adds a shared-defaults/frontmatter equality test).

Return a DELTA revision of your final plan (agents/006-planner-finalize-result.md), not a full rewrite:
for each affected section (2.1–2.8, acceptance criteria, ownership, verification) give the exact
replacement or addition text, so the coordinator can hand implementers "006 + this delta" as the
settled plan. Specifically settle:
- packaging (scripts/plugin-package.mjs runtime list) and the fixed-list tests/static import guard;
- import graph: dispatch-profile.mjs has no local imports; task-record.mjs imports evaluateProfile;
  workerState injected via consumer() deps;
- exactly where checks run (recordTask on the new event only vs stateFor stored-mode ordering);
- call/record order and failure handling in the protocol;
- ledger/report labelling of runtime-computed "to send / supplied by installed definition file" vs
  hook-observed sent (requested_*) vs observed, including definition-supplied model expecting a null
  hook requested_model, full-ID exact comparison and inherit "not comparable";
- report `dispatches` only when any dispatch has profile_evidence; follow-up filtering; preserved
  snapshots; behaviour when record verification fails (pick one and justify);
- unconfigured dispatch-profile mirrors existing reuse rules and refuses resume without runtime_id;
- explicit anchor tracking in workerState (resume-after-resume);
- report configured column from profile_evidence.configured, noting differing hook configured_*;
- env warning naming FORCE/EFFORT_LEVEL (beats parameter) vs plain SUBAGENT_MODEL (does not), surfaced
  to the user before dispatch;
- legacy-anchor reason text distinguishing legacy profile record vs dispatched before adoption;
- m6 example note and D-14 test; m10 docs scope; m2 citation correction (override for kordrun agents
  is documented, not live-observed).
Update the ownership table and acceptance criteria accordingly (keep at most two implementers plus
one test writer, disjoint files). Targeted reads only.
