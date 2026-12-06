Planner resume (same worker W-planner; task 2026-12-06-configuration-aware-agent-profiles)

You stopped at your 30-turn limit before producing the draft. Stop exploring: you have read enough.
Write the complete DRAFT plan now from what you already know, as requested in
agents/002-planner-prompt.md, using at most a few targeted reads to confirm specific lines.

New facts to integrate (do not re-research them):
- Docs research result: docs/tasks/2026-12-06-configuration-aware-agent-profiles/agents/001-runtime-research-result.md.
  Key points: Agent `model` parameter takes aliases only and wins over definition; full IDs only in
  definition frontmatter; per-call `effort` overrides definition effort and stays in effect on
  resume; CLAUDE_CODE_EFFORT_LEVEL / CLAUDE_CODE_SUBAGENT_MODEL_FORCE override both (observed only);
  a passed model alias is kept on resume; SendMessage has no model/effort/turn controls; maxTurns:
  "returns its output marked as partial, and Claude can resume it"; project `.claude/agents/` defs
  hot-reload and override plugin agents by name, but names cannot contain ':' (so a project file
  cannot shadow `kordrun:planner`); PostToolUse(Agent) tool_response has resolvedModel/modelsUsed,
  no turn count or stop reason; hook common input has `effort.level` (level actually run).
- Live observation in this session (coordinator, from the bound collector store): your own fresh
  dispatch sent no model/effort parameters; PostToolUse recorded observed resolvedModel
  claude-opus-5-5; you made exactly 30 API requests (50 tool uses) and the Agent notification said
  "stopped at its 30-turn limit (partial result; SendMessage to continue)"; no SubagentStop hook was
  captured at the limit. So a turn appears to be one model request, the limit yields a partial
  result, and no hook payload carried a stop reason. This resume itself tests whether a resume gets a
  fresh turn budget.

Return the full draft plan as your final answer (goal, exclusions, design a–g, material questions
with options and your recommendation, numbered acceptance criteria, code map, ownership for at most
two implementers plus one test writer with disjoint files, verification plan).
