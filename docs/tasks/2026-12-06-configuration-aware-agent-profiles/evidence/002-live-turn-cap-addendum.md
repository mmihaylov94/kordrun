# Live observation addendum: second turn-cap sample (coordinator, 2026-12-06)

Same source and method as evidence/001 (bound collector store for this session; event timestamps are
the collector's; this file was written afterwards from the stored events).

## O5. kordrun:test-writer (D011, installed definition maxTurns 60, model sonnet, effort high)

- No Agent parameters were sent; PostToolUse(Agent) resolvedModel `claude-sonnet-5-5`.
- Exactly 60 `api_request` events before the run ended; the Agent notification said "stopped at its
  60-turn limit (partial result ...)" and that the agent "stopped with background work of its own still
  running" and "may resume on its own when that work completes".
- Second sample consistent with O1: one turn = one model request; the cap ends the run with a partial
  result surfaced only by the Agent notification (no hook stop reason).

## O6. Automatic continuation without a coordinator message (recorded as D012)

- About 20 minutes after the cap, SubagentStart fired again for the same agent ID without any
  coordinator SendMessage; 2 further `api_request` events followed, then SubagentStop with
  `effort.level: high`, and the agent delivered a complete report.
- Interpretation: a capped agent that had started its own background work was continued by the runtime
  when that work completed; that continuation is a new run under the same ID and was not refused by the
  earlier 60-request count (consistent with O2: the cap applies per run).

## O7. Coordinator resume of the same agent (D013)

- SendMessage resumed it again; SubagentStart, further requests, completion with a report.

Not established: whether each continued run receives the full maxTurns budget (none of these runs came
close to it), and any hook-carried turn count or stop reason.
