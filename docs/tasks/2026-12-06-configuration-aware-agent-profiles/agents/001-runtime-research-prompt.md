Research brief (task 2026-12-06-configuration-aware-agent-profiles, helper research; read-only, no code changes)

Context: Kordrun is a Claude Code plugin whose workflows dispatch named subagents (`kordrun:planner`,
`kordrun:implementer`, ...) through the Agent tool and resume them with SendMessage. A project config
can set per-role `model` (alias or full model ID such as `claude-opus-5-5`), `effort`
(low|medium|high|xhigh|max) and `max_turns` (integer >= 1). We must apply only what Claude Code can
actually enforce, and document the rest honestly. A prompt asking an agent to use a model, effort or
turn limit does not count as enforcement.

Already observed in this session's tool schemas (do not re-derive; confirm or contradict with docs):
- Agent tool parameters: `model` enum [sonnet, opus, haiku, fable] (override of the definition's
  model), `effort` enum [low, medium, high, xhigh, max] (description: set only when the user or
  instructions such as CLAUDE.md or a skill explicitly ask), no max-turns parameter.
- SendMessage (resume by name/agentId "from its transcript"): parameters to, message, summary,
  notify_when_idle only; no model/effort/turn controls.
- Plugin agent definitions carry frontmatter `model`, `effort`, `maxTurns`.

Answer from official Claude Code documentation (docs.claude.com / code.claude.com, Agent SDK docs,
changelog), citing the URL for every claim, and mark anything undocumented as "not documented":
1. Subagent definition frontmatter: which of model, effort, maxTurns are supported; accepted model
   values (aliases, full IDs, `inherit`); precedence between the Agent tool `model` parameter, the
   definition's model, CLAUDE_CODE_SUBAGENT_MODEL and similar env vars.
2. Agent tool `effort` parameter: documented semantics and precedence vs definition `effort` and
   CLAUDE_CODE_EFFORT_LEVEL.
3. maxTurns semantics: what counts as a turn, what happens when the limit is reached (error, partial
   result, stop reason reported to the caller?), and whether a resumed subagent (SendMessage /
   resume) gets a fresh turn budget, a cumulative one, or none.
4. Resume semantics: when a subagent is resumed, does it keep its original model/effort, re-read the
   definition, or use something else? Can model/effort be changed on resume?
5. Whether agent definitions (project .claude/agents, plugin agents) created or edited mid-session
   are picked up without restarting, and whether a project-level definition can override a plugin's
   namespaced agent.
6. Hook payloads: fields available in SubagentStart, SubagentStop and PostToolUse for the Agent tool
   (e.g. resolvedModel, modelsUsed, effort, turn count, stop reason, maxTurns reached flag), and any
   OpenTelemetry attributes for subagent model/effort/turns.

Return a concise structured report with one section per question: finding, citation URL(s), and
confidence (documented / inferred / not documented). Do not speculate beyond the sources.
