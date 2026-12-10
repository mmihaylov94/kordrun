# F001 plan

Requested delta: fix the two project-routing blockers on PR #17, add regressions, run the focused suites,
append the evidence, update the PR and verify both required checks on the final head.

Findings (reproduced in [evidence/001-reproduction.md](evidence/001-reproduction.md)):

- **F1.** Quoted-key (`"disable-model-invocation": true`) and spaced-key
  (`disable-model-invocation : true`) manual-only skills are eligible, and the recorder accepts them.
- **F2.** A specialist whose agent file has `name` and `maxTurns` but no `description` is selected by
  routing and approved by `dispatch-profile --agent`. The recorder trusts the same status.

Route: lightweight (default), citing follow-ups/F001/prompt.md. The work is a bounded correction inside the
existing design. The implementer writes the regressions, and the reviewer reviews independently. No planner,
critic or test writer is needed.

Assignment (W-impl-runtime, resumed; owns the files below):

1. `tools/workflow/frontmatter.mjs`
   - `parseFrontmatter` also reads top-level keys written in YAML's other plain forms: a single- or
     double-quoted key, and spaces or tabs before the colon.
   - Add a strict `modelInvocation(source)` that returns `absent`, `false`, `true` or `undetermined`:
     - `true` or `false`: exactly one line mentions the setting. That line is a column-0 key line
       (plain or quoted key, optional spaces before `:`, then a space or tab), and its plain value is
       `true|True|TRUE` or `false|False|FALSE`, optionally followed by a ` #` comment.
     - `undetermined`: everything else. Examples: a quoted value, other strings, an empty or null value,
       a value on the next line, a block scalar, `key:value` with no space, an indented or repeated key,
       a flow or complex key, a double-quoted key with escapes, or the name mentioned on any other line
       (fail closed).
     - `absent`: no line mentions the setting.
2. `tools/workflow/routing.mjs`
   - `inspectSkill`: `true` gives `manual-only`, `undetermined` gives `manual-only-unparsed`, and
     `absent` or `false` continues.
   - `inspectAgentDefinition`: add status `description-missing` (after `name-mismatch`) when the
     unquoted `description` is missing or blank. Ranking, `dispatch-profile` and the recorder then exclude
     or refuse it through their existing `status !== 'ok'` checks.
   - Add the new statuses to the named drift reasons.
3. `tools/workflow/dispatch-profile.mjs`: the blocked message names the description requirement
   (diagnostic `agent.definition-description-missing`).
4. `tools/workflow/task-record.mjs`: refusal messages stay specific for `manual-only-unparsed`
   ("its invocation setting cannot be determined").
5. Tests, written first and run RED against the unfixed code, then GREEN. The RED and GREEN output is
   saved in the result.
   - `tests/routing-skills.test.mjs`: both variants are excluded. Further undetermined forms are excluded.
     An ordinary skill and explicit `false`/`False` stay eligible. Plus `modelInvocation` unit cases.
   - `tests/routing-record.test.mjs`: the recorder refuses both variants (audit untouched). An ordinary
     skill and explicit `false` are accepted.
   - `tests/routing-agents.test.mjs`:
     - Missing and blank (`description:`, `description: ""`, an empty block) descriptions are excluded as
       `description-missing`, and the dispatch falls back to built-in.
     - `dispatch-profile --agent` is blocked with `agent.definition-description-missing`, and the recorder
       refuses that agent.
     - A valid specialist is still selected, dispatches and records.
6. Docs:
   - WORKFLOW.md (skills and specialists eligibility), USER_WORKFLOWS.md (how skills are selected),
     AUDIT.md (recorder rules) and VALIDATION_CASES.md §20.
   - State the YAML forms, the fail-closed rule and the description requirement.

Checks (single runner, coordinator, on one frozen snapshot):

- `npm run validate`
- `npm run test:shards`
- `node --test` on tests/routing-skills, routing-agents, routing-record, config-specialists,
  test-writer-routing, routing-replay and plugin (.test.mjs). plugin.test.mjs is included because it reads
  frontmatter.
- The reproduction script must then pass.

Hosted CI runs the full suite on the published head.

Review: resume W-reviewer (afbffd5bad6775934) for an independent targeted review with the actual results.

Acceptance:

- R1 to R3 pass.
- The new regressions fail before the fix and pass after it.
- Ordinary skills, explicit `false` and valid specialists are unchanged.
- Docs match the behaviour.
- The reviewer closes the gate.
- Both required checks pass on the final head.
- The PR is left open.

Repair limit: two rounds for F1 and F2.
