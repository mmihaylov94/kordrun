# Decisions

User decisions are marked (user) with their clarification; coordinator and agent choices are marked
(coordinator) with the reason.

- D-01 (user, C1): max_turns. Use the installed cap only when it is verified equal to or lower than
  the configured cap; warn when lower and record the cap in effect. Block the role when the installed
  cap is higher or cannot be verified. The cap is per run, including each resumed run.
- D-02 (user, C2): full model ID or `inherit`. Use the installed definition only when it declares the
  exact configured ID, or explicitly declares `inherit` when the configuration requests `inherit`.
  Otherwise block the role and list the aliases a caller can send.
- D-03 (user, C3): a changed sendable profile (model alias or effort) on a worker that would be resumed
  triggers an automatic replacement with a recorded reason; identities stay distinct; repair limits
  are not reset.
- D-04 (user, C4): configured tasks always send the sendable configured values (model alias, effort)
  on fresh and replacement dispatches.
- D-05 (coordinator): live runtime probes were run in this session (evidence/001) to establish
  fresh/resume behaviour instead of relying on documentation alone; a docs research helper (D001,
  claude-code-guide) supplied cited documentation. Both are recorded as dispatches.
- D-06 (coordinator): D002 and D003 recorded `profile {opus, high}` although no Agent parameters were
  sent; those values were supplied by the installed planner definition. The records are immutable and
  stay as written; this note clarifies their meaning. New dispatches will distinguish parameter-sent
  from definition-supplied values.

## Critique dispositions (critic result agents/007-critic-result.md)

All findings accepted (coordinator), after checking the cited evidence where it decides the outcome:
B1 verified at scripts/plugin-package.mjs:11-12 (fixed runtime file list); m6 verified at
docs/workflow-config/examples/hypothetical-notes-cli.example.json (test-writer max_turns 40 < installed 60).

- D-07 B1 accepted: Implementer A owns scripts/plugin-package.mjs; test writer owns tests/plugin.test.mjs
  and tests/verification.test.mjs fixed lists and the static import guard.
- D-08 M1 accepted: profile_evidence.requested is runtime-computed "to send/supplied"; the ledger labels
  it so, keeps the coordinator-reported caveat for the act of sending, and the report compares it with
  hook-observed requested_* (sent) values.
- D-09 M2 accepted: order is dispatch-profile -> record dispatch (gate) -> Agent/SendMessage; a failed
  record means no dispatch; a call not made after recording gets a cancelled result.
- D-10 M3 accepted: requirement and recomputation run in recordTask on the new event only; stored-mode
  config_record ordering check lives in stateFor; legacy configured-task fixture required.
- D-11 M4 accepted, variant: the report adds `dispatches` only when at least one dispatch carries
  profile_evidence, so unconfigured and legacy exports (and report_id) are unchanged; follow-up exports
  filter to dispatches recorded inside the round; preserved snapshots unchanged; record verification
  failure in the report degrades with an explicit note (planner to confirm).
- D-12 M5 accepted: dispatch-profile.mjs imports no local module; workerState is injected.
- D-13 m1–m10 accepted as stated. m9: keep the legacy-anchor replacement (planner choice) with reason
  text naming the case, and document the cost.
- D-14 coordinator addition: shared default profiles (config-defaults.v1.json values.agents.profiles)
  currently equal plugin/agents frontmatter for all seven roles (checked); add a regression test that
  they stay equal, since a divergence would block every configured project under D-01/D-02.

## Code review dispositions (reviewer result agents/016-reviewer-resume-result.md; repair round 1)

- D-15 M1 (docs, AC16) accepted: coordinator applies the docs-drafter patches (agents/015-docs-draft-result.md)
  with the m6/m9/m10/m2 wording, plus the m6 YAML-quoting limitation below; affected review follows.
- D-16 M2 accepted: the test harness must not pass CLAUDE_CODE_EFFORT_LEVEL / CLAUDE_CODE_SUBAGENT_MODEL /
  CLAUDE_CODE_SUBAGENT_MODEL_FORCE from the caller's environment to runtime fixtures; test writer fixes it
  (tests/runtime-fixtures.mjs assigned to the test writer for this round).
- D-17 m1 accepted: strengthen the AT-12 guard for dispatch-profile.mjs to reject process API use after
  stripping comments and string literals (test writer).
- D-18 m2 no change: the runtime `record` command already runs taskContext (plugin-runtime.mjs:560), which
  stops configured tasks with "configuration changed since the last resolution; run runtime resume ...
  first" (plugin-runtime.mjs:381-386); a coordinator cannot record a dispatch against an unresolved change.
- D-19 m3 accepted: when the computed decision is replacement-required, the recorded reason must equal the
  generated reason; a replacement chosen for another reason keeps free text (implementer A).
- D-20 m4 accepted: AUDIT.md states that a preserved snapshot keeps the dispatches section it was saved
  with (implementer B).
- D-21 m5 accepted: profile enforcement steps aside for a duplicate dispatch ID and for mode new on an
  existing worker so the structural replay error is reported (implementer A).
- D-22 m6 accepted as fail-closed: quoted or commented frontmatter scalars block the role; documented as a
  limitation, no parser change (docs).

## Re-review dispositions (agents/022-reviewer-rereview-result.md; repair round 2, the last allowed)

- D-23 N1 accepted: plugin/docs/WORKFLOW.md turn-limit text aligned with the two live samples and the
  automatic-continuation observation (implementer B).
- D-24 N2 accepted: plugin/docs/AUDIT.md lists refused reuse (unknown runtime ID, another parent session)
  among the cases whose generated reason is recorded verbatim (implementer B).
- D-25 N3 accepted: plugin/docs/FOLLOW_UP.md says the replacement's runtime ID is null until the result
  supplies it (implementer B).
- D-26 N4 accepted: the AT-12 guard scans `${...}` template expressions as code and rejects `\bprocess\b`
  on the stripped source (test writer).
- D-27 N5 accepted: roadmap wording "documented, not live-observed" for the model override (coordinator).
- D-28 N6 no change: a duplicate ID without profile_evidence reports the missing-evidence error; message
  order only, the record is still rejected.
