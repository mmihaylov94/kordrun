# Live Claude runtime observations (coordinator, 2026-12-06)

Source: hook and OTLP `api_request` events captured by the existing local collector store for the bound
session of this task (binding recorded by runtime bind). Values below are copied from the normalized
event files; agent IDs are shortened to six characters. These are observations of one Claude Code
session on Windows, not fixture tests. Recording note: this file was written after the events, from
the stored events; event timestamps are the collector's, not this file's.

Note on agent result files: the planner result (agents/003-planner-resume-result.md) is the text of the
Agent completion notification, with the notification's HTML escaping of `<` and `>` decoded. The
research result (agents/001) is likewise the notification text; the background transcript file was not
readable from this shell.

## O1. Installed definition only (no parameters sent): D002, kordrun:planner

- Agent tool input carried no `model` or `effort` (hook `requested_model` and `requested_effort` null).
- PostToolUse(Agent) `tool_response.resolvedModel`: `claude-opus-5-5` (definition `model: opus`).
- 30 `api_request` events, each `model claude-opus-5-5`, `effort high` (definition `effort: high`),
  `query_source agent:custom`; 50 tool uses reported by the Agent notification.
- The Agent notification: "stopped at its 30-turn limit (partial result; SendMessage to task-id to
  continue)"; "It was still calling tools and had produced no report". Definition `maxTurns: 30`.
- No SubagentStop hook event was captured for this agent at the limit. No hook payload carried a turn
  count or stop reason.

Interpretation (observed, one sample): one turn corresponds to one model request (30 requests at a
30-turn cap, while 50 tool calls were made); reaching the cap returns a partial result to the caller
through the Agent notification, not through any captured hook field.

## O2. Resume of the capped agent: D003, same runtime agent

- SendMessage (no model, effort or turn parameters exist on it) resumed the agent.
- SubagentStart fired again; no PostToolUse(Agent) event (the resume is not an Agent tool call).
- 2 further `api_request` events (requests 31 and 32 overall), `claude-opus-5-5`, `effort high`; then
  SubagentStop with `effort.level: high`. The agent completed with its report.

Interpretation: a resume is not refused by the previous cap and does not count turns cumulatively
against it (the run went past 30 total requests). Consistent with the documented "a resume starts a
new run of the agent under the same ID"; whether the new run's budget is a full fresh maxTurns was not
exercised (the run used 2 requests).

## O3. Fresh dispatch with explicit parameters: D004, general-purpose probe

- Agent tool input: `model: "haiku"`, `effort: "low"` (hook `requested_model haiku`,
  `requested_effort low`).
- PostToolUse(Agent) `resolvedModel`: `claude-haiku-5-5` (requested alias differs from the observed
  runtime identifier, as expected).
- `api_request`: `claude-haiku-5-5`, `effort low`, `query_source agent:builtin:general-purpose`.
- SubagentStop `effort.level`: `low`.

## O4. Resume of the parameterized probe: D005

- SendMessage with no parameters.
- SubagentStart; `api_request` `claude-haiku-5-5`, `effort low`; SubagentStop `effort.level: low`.

Interpretation: the per-call model alias and effort sent on the original Agent call stay in effect on
resume (matches the documented behaviour); SendMessage cannot change them.

## Not observed

- Any mechanism to send `max_turns` on an Agent call or a resume (none exists in the tool schemas).
- A full model ID through the Agent `model` parameter (the schema enum is sonnet, opus, haiku, fable).
- The behaviour of `CLAUDE_CODE_EFFORT_LEVEL` or `CLAUDE_CODE_SUBAGENT_MODEL*` (not set here).
- A turn count, stop reason or "cap reached" flag in any hook payload.
