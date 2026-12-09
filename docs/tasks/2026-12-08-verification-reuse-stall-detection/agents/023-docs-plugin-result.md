# D023 result (W-docs-plugin, completed)

Exact final report returned by the docs worker, copied from its completion notification. Reported usage: 39 tool
uses, 67951 ms, 41843 subagent tokens.

Coordinator verification of its "not confirmed" items (grep, not an agent claim): `device.expansion-unverifiable`
(`tools/workflow/device-scope.mjs:211`), `device.scope-needs-case` (`:181`) and the `route_summary` output field
(`tools/workflow/verification.mjs:854,1074`) exist as named.

---

D023 (W-docs-plugin) is applied: I appended text to all nine assigned files in `c:\Users\mmiha\Programming\kordrun-verification` and touched nothing else. I did not run tests.

**Files changed**
- `plugin\docs\AUDIT.md` has a new "Progress and progress-state" section. It covers:
  - the input shape and wait kinds;
  - the frequency rule, one open wait per kind and ref, and the `expected_minutes`, `resets_at`, `started_at` and `declared_after_fact` constraints;
  - that `progress-state` is runtime-only and refused by `record --input`;
  - the privacy rule (no session IDs, agent IDs or models);
  - that `status.md` and the audit report show recorded state only, that tasks without these records render the same, and that older recorders can't read them.

  Under "Reusing verification" it also adds the version 2 evidence fields (`route`, `prior`, `execution_context`, `reused_results`, `device`) and the device diagnostic codes. Version 1 evidence is unchanged.
- `plugin\docs\WORKFLOW.md` has a paragraph on `--prior` and `--context`, the route actions (`run`, `reused`, `covered`), and `device_status` and `route_summary`. It states the `ci-readiness` device reasons, including `device-unknown-status`, and has a new "Progress" subsection: `runtime progress`, records only at phase changes and wait start/end, usage-limit pauses declarable after the fact, no process control.
- `plugin\docs\FOLLOW_UP.md` now says to pass `--prior` the original round's last passing evidence, and that a follow-up records progress the same way.
- `plugin\skills\test\SKILL.md` has a version 2 paragraph covering:
  - the `route` quote and running only the `run` lines;
  - the scope choice;
  - `device_status` and `route_summary`;
  - runner-reported argv and tool versions;
  - progress records only at phase changes and command or device waits.
- `plugin\skills\ci\SKILL.md` lists the device reasons as blocked or pending, says to report them and never waive them, and says to record a CI wait (kind `ci`, `ref` the head SHA) at the start and end of polling only.
- `plugin\skills\task\SKILL.md`, `plugin\skills\bug\SKILL.md` and `plugin\skills\follow-up\SKILL.md` each get a short progress and wait sentence. The `runtime override` and `local commit` phrases that OV-20 matches are untouched.
- `docs\WORKFLOW_AUDIT_RECORDS.md` has a paragraph briefly adding the `progress` and `progress-state` record types, linking to the plugin audit doc.

All of it is described as fixture-tested only, with no live acceptance.

**Confirmed against code**
- I checked the `progress` input keys and wait constraints against `tools\workflow\task-record.mjs`.
- I checked the route action names against `tools\workflow\verification-route.mjs`.
- I checked the `ci-readiness` device reason codes against `tools\workflow\ci-readiness.mjs`.

**Not confirmed in code**
- The exact `device` evidence field shapes and the diagnostic codes `device.expansion-unverifiable` and `device.scope-needs-case`. I took them from the task notes and did not re-read the checker. In AUDIT.md I kept this wording general, and I gave no depth-limit number.
- That the output field is literally named `route_summary` in `verify check`. The draft named it and I didn't grep for it.
- Whether the phrase "prior-evidence chain has a depth limit" in AUDIT.md matches the code exactly.
- The minimum-runtime and upgrade-order text. I refer to the user workflows guide, which the other worker owns, and did not check what it says.
