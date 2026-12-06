## Research report: subagent model, effort and turn controls

Sources read: [sub-agents](https://code.claude.com/docs/en/sub-agents.md), [hooks](https://code.claude.com/docs/en/hooks.md), [monitoring-usage](https://code.claude.com/docs/en/monitoring-usage.md), and the docs map [claude_code_docs_map.md](https://code.claude.com/docs/en/claude_code_docs_map.md). Several pages are long and were read in chunks through a summarizing fetch, so exact wording should be spot-checked before quoting. Labels: **documented** = stated on the page; **inferred** = my deduction; **not documented** = absent from what I read.

### 1. Subagent definition frontmatter

- **Supported fields:** `model`, `effort`, `maxTurns` are all supported. Only `name` and `description` are required. Unknown fields are ignored without error. Source: [sub-agents](https://code.claude.com/docs/en/sub-agents.md). Confidence: documented.
- **Accepted `model` values:** `sonnet`, `opus`, `haiku`, `fable`, a full model ID (example given: `claude-opus-5-5`), or `inherit`. Omitting it uses the precedence below. Confidence: documented.
- **Model precedence (first that applies wins):** (1) the per-invocation `model` parameter on the Agent tool call, which takes an alias only, not a full ID or `inherit`; (2) the definition's `model` field, including `inherit`; (3) `CLAUDE_CODE_SUBAGENT_MODEL`; (4) the main conversation's model, or the spawning subagent's model for nested subagents. Confidence: documented.
- **Overrides:** `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` (v2.1.257+) makes Claude Code ignore both the definition's `model` and the per-invocation parameter. Forks and `model: inherit` skills still use the parent model. `CLAUDE_CODE_SUBAGENT_MODEL` alone does not change the built-in Explore and Plan subagents. Confidence: documented.
- **Implication for Kordrun:** a full model ID such as `claude-opus-5-5` can only be set in the definition's frontmatter, not in the Agent call's `model` parameter.

### 2. Agent tool `effort` parameter

- Per-invocation `effort` (v2.1.292+) overrides the definition's `effort` field and stays in effect on resume. It applies to non-fork subagents. Confidence: documented ([sub-agents](https://code.claude.com/docs/en/sub-agents.md)).
- `CLAUDE_CODE_EFFORT_LEVEL` takes precedence over both the parameter and the definition field. Confidence: documented.
- With none of these set, a non-fork subagent uses, in order: the spawning subagent's effort or a turn-level effort (such as a skill's), then `CLAUDE_CODE_SUBAGENT_EFFORT`. If none is set and the subagent runs on the main model, it uses the session level (`/effort` or `--effort`). On a different model, that level does not apply. Confidence: documented, but this ordering came from a summarized read. Verify `CLAUDE_CODE_SUBAGENT_EFFORT` verbatim.
- Accepted levels: `low`, `medium`, `high`, `xhigh`, `max`, and availability depends on the model. If the model does not support the requested level, the hooks page says the level that actually ran is reported in `effort.level`. Confidence: documented.

### 3. `maxTurns` semantics

- Documented: "Maximum number of agentic turns before the subagent stops. When the subagent reaches the limit, Claude Code returns its output marked as partial, and Claude can resume it to continue." The partial marking requires v2.1.246+. Confidence: documented.
- What counts as one turn: not documented.
- Default when omitted: not documented.
- Exact form of the partial marker, and whether it appears in the Agent tool result: not documented. The Agent tool result fields I read list `status` as `"completed"` (foreground) or `"async_launched"` (background) and do not mention a partial value. Confidence for that point: inferred from the field list.
- Whether a resumed subagent gets a fresh turn budget, a cumulative one, or none: not documented.
- Stop reason reported to the caller: only the partial marking is documented. Turn count and stop reason are not reported in the hooks or OTel docs I read.

### 4. Resume semantics

- Resume is done with `SendMessage`, using the agent ID or name as `to`. Confidence: documented.
- A resumed subagent "retain[s] its full conversation history, including all previous tool calls, results, and reasoning." Confidence: documented.
- If Claude passed a model alias on the Agent call, the subagent keeps that alias on resume or follow-up. Confidence: documented.
- A per-invocation effort "stays in effect when the subagent is resumed." Confidence: documented.
- A resume "starts a new run of the agent under the same ID." Confidence: documented.
- Whether resume re-reads the definition file: not documented.
- Whether `SendMessage` can change model or effort on resume: not documented. The documented controls are the alias and effort rules above. `SendMessage` has no model or effort parameter in the page text I read.
- Whether a resume gets a fresh `maxTurns` budget: not documented (see section 3).

### 5. Mid-session definition changes and namespace precedence

- Changes to `~/.claude/agents/` and `.claude/agents/` are picked up without a restart. Claude Code detects them within a few seconds, and the next delegation uses the updated definition. Exceptions: `.claude/agents/` inside `--add-dir` directories is not watched, and sessions started with `--disable-slash-commands` do not watch these directories. Confidence: documented.
- Name-collision priority, highest first: managed settings (1), `--agents` CLI flag (2), project `.claude/agents/` (3), user `~/.claude/agents/` (4), plugin `agents/` (5). Within nested project directories, the definition closest to the working directory wins. Confidence: documented.
- So a project-level definition with the same name overrides a plugin agent. Plugin agents appear under scoped names such as `my-plugin:reviewer`, and names cannot contain `:`. Confidence: documented.
- Whether a plugin's unscoped reference resolves differently from the priority table: not documented.
- Whether plugin reloads mid-session pick up changes: not documented in the pages I read (`plugins/components.md` was not fetched).
- Plugin agents accepting `model`, `effort` and `maxTurns` frontmatter specifically: inferred from the general subagent field list. Not checked in the plugin docs.

### 6. Hook payloads and telemetry

**Common input fields (all events, per [hooks](https://code.claude.com/docs/en/hooks.md)):**
- `effort`: object with `level` (`low` to `max`). Documented for `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop` and others with a tool-use context. This is the only documented field that reports the effort level that ran.
- `agent_id`: unique ID of the subagent the hook fires in.
- `agent_type`: agent name (for example `"Explore"` or `"security-reviewer"`).
- `transcript_path`, `session_id`, `cwd`, `permission_mode`, `hook_event_name`, `prompt_id`, `scratchpad_dir`.

**SubagentStart / SubagentStop:**
- The `matcher` filters on agent type. `SubagentStop` should read `last_assistant_message` for the subagent's final text. Documented.
- I could not reach the full per-event input field lists for these two events. The fetch was truncated before those sections. Confidence on the full schema: not verified.
- Resolved model, turn count, stop reason, maxTurns-reached flag: not documented in the parts I read.

**PostToolUse for the Agent tool.** `tool_response` fields for a completed foreground call, per the hooks page (PreToolUse section):
- `status`, `agentId`, `content`
- `resolvedModel`: model the subagent started on. Documented.
- `modelsUsed`: set only when the model changed mid-run. Documented.
- `totalTokens` (final request only), `totalDurationMs`, `totalToolUseCount` (excludes `SubagentHandback`), `usage`.
- Not documented in this payload: effort, turn count, stop reason, maxTurns or a partial flag. `totalToolUseCount` counts tool calls, not turns.

**OpenTelemetry ([monitoring-usage](https://code.claude.com/docs/en/monitoring-usage.md)):**
- `agent_id` and `parent_agent_id` on events (v2.1.310+). Documented.
- `agent.name` on cost, token and `api_*` events. Built-in and official-marketplace names appear verbatim; other user-defined names become `"custom"`. So a Kordrun agent name will appear as `custom`. Documented.
- `model` on cost, token, `api_request`, `api_error`, `api_refusal` and body events. Documented.
- `effort` on `claude_code.cost.usage`, `claude_code.token.usage`, `api_request`, `api_error`, `api_refusal`. Absent when no effort level is sent. Documented.
- `query_source` includes `"subagent"` on metrics. Documented.
- `subagent_type` appears in `tool_parameters` only with `OTEL_LOG_TOOL_DETAILS=1`. Documented.
- Turn-count attribute: not documented. The page's events list mentions a "subagent completed" event, but I did not read it.

### What this means for Kordrun

- **Enforced by Claude Code, verifiable:** `model` (via frontmatter, or the alias-only Agent parameter), and `effort` (via frontmatter, the Agent parameter, or the env vars). Runtime evidence is available through `resolvedModel` in the Agent PostToolUse `tool_response`, and through `effort` in common hook input and OTel.
- **Enforced by Claude Code, not verifiable from docs:** `maxTurns`. The documented behavior is that output is marked partial and can be resumed. Turn counting, the default, and the resume budget are not documented. Kordrun should not claim a verified turn limit from these docs alone.
- **Conflict risk:** a per-call `effort` parameter overrides the definition's `effort`, and `CLAUDE_CODE_EFFORT_LEVEL` overrides both. Setting the same value in one place only avoids silent override by env vars.
- **Model IDs:** full IDs must go in definition frontmatter. The Agent call's `model` parameter accepts aliases only.
- **Scope caveat:** the doc field list is for subagent definitions generally. Kordrun's plugin agents should be checked against `plugins/components.md` before relying on `maxTurns` there.

### Gaps and limitations

- `hooks.md` SubagentStart and SubagentStop sections were not reached (truncated).
- The rest of `monitoring-usage.md` (the "subagent completed" event) was not read.
- `plugins/components.md`, the Agent SDK subagent page (not located in the map), and `sub-agents.md` beyond about 114k characters were not read.
- The hooks page said the `SubagentStart` and `SubagentStop` matchers filter on agent type but did not show the values.

Sources:
- https://code.claude.com/docs/en/sub-agents.md
- https://code.claude.com/docs/en/hooks.md
- https://code.claude.com/docs/en/monitoring-usage.md
- https://code.claude.com/docs/en/claude_code_docs_map.md
