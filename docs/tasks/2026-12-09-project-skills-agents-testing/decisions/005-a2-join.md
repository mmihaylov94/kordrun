# Decision 005: A2 join (coordinator)

A2 report: agents/012-impl-a2-result.md. Scoped result: 254 tests, 250 pass, 4 fail.

## The four failures

1. `routing-agents.test.mjs:215`. Accept A2's behaviour: `--agent kordrun:<role>` names the built-in
   agent for new and anchored workers alike, consistent with decision 004 item 3. W-tests removes the
   stale list item.
2. `routing-agents.test.mjs:309-310`. Accept A2's behaviour: a blocked profile takes precedence over
   replacement. W-tests expects `blocked` for the `no-maxturns` swap, and adds a second usable implementer
   specialist to the fixture so the usable swap is still covered.
3. `routing-record.test.mjs:404`. This is a test error: event order is not guaranteed. W-tests selects the
   event by agent_id.
4. `test-writer-routing.test.mjs:105`. This is a test error: WORKFLOW.md wraps "Scoped test" and "command"
   across a line break. W-tests matches whitespace (`/scoped\s+test\s+command/i`). The docs text is correct.

## Departures accepted

- A replacement that omits `agent` or `skills` inherits the worker's current values. This supersedes the
  M2 wording "absent = built-in/none on replacement". New dispatches keep that meaning. It follows from
  decision 004 item 3 (dispatch-profile keeps the anchor's agent without `--agent`), and `--agent
  kordrun:<role>` is the explicit way back to the built-in agent.
- A specialist resume is evaluated against the anchor's recorded definition, without repository checks.
  Drift is advisory only (consistent with M6).
- A replacement that inherits a project agent with a changed definition restates `agent` with the
  current hash.
- Hook: in a configured task, a non-kordrun agent type that is not a single-role specialist gets null
  configured values.

## Docs corrections queued for the verify-wave docs draft

- plugin/docs/WORKFLOW.md:243-246 still mentions `usage.agent-anchor`.
- The replacement-inheritance rule must be reflected in WORKFLOW.md, AUDIT.md and USER_WORKFLOWS.md.

Next: resume W-tests for the integrated run of all six new files (it fixes items 1–4 and updates the
AC16 test), then freeze and run the checks.
