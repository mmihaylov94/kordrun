---
name: follow-up
description: Continue a Kordrun task or bug when the user explicitly requests /kordrun:follow-up, including a pasted command with a multiline prompt. Reuse available agents and preserve the original audit. Not for ordinary discussion or unrelated new tasks.
disable-model-invocation: false
argument-hint: "[<task-dir>] <follow-up request>"
---

Read the current project's guidance, ${CLAUDE_PLUGIN_ROOT}/docs/WORKFLOW.md and
${CLAUDE_PLUGIN_ROOT}/docs/FOLLOW_UP.md. Use its linked audit schema.
Runtime: ${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs.
Actual session: ${CLAUDE_SESSION_ID}; an unexpanded value is unavailable, never an identity.
Request (may span multiple lines):
$ARGUMENTS

Accept command and full prompt in one message, whether directly dispatched or routed through the
Skill tool. Recover omitted arguments from the invoking message. Do not ask for a separate prompt,
reinvoke this skill, launch a nested Claude process or clear the original task's conversation.
Resolve an omitted task path only from unambiguous current task/session evidence; ask if ambiguous.
Use runtime resume and bind, then the numbered follow-up recorder transitions before delegation.
Resume re-resolves configuration; read its configuration summary and keep scratch files in the
scratch directory reported by prepare. Before every kordrun: Agent call or resume, run
dispatch-profile and follow the protocol's Dispatch profiles section: raise unshown warnings, record
first, then call with exactly its agent_parameters; a resume sends nothing, replacement-required means
a replacement with its reason (including legacy anchors without profile_evidence), and a blocked role
gets a checkpoint, not a dispatch.
Follow the shorter continuation sequence; a full planner/critic cycle is conditional, not routine.
Resume actual worker IDs when available in this parent session, with compact changed-facts handoffs.
Preserve independent review, required checks, exact prompt/result evidence and delivery gates.
Read the packaged test, commit and ci guidance when needed. Never merge automatically.

Before returning a completed, blocked or cancelled result, preserve the final outcome report and
record it as specified in ${CLAUDE_PLUGIN_ROOT}/docs/OUTCOMES.md; link the saved report in the reply.
