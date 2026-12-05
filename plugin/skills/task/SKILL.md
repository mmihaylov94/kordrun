---
name: task
description: Run the Kordrun feature workflow when the user explicitly requests it, including a pasted /kordrun:task with a multiline prompt. Not for ordinary coding requests or discussion of the workflow.
disable-model-invocation: false
argument-hint: "[--branch <name>] [--base <ref>] <request> | docs/tasks/<task-id> [follow-up request]"
---

Read the current project's AGENTS.md, CLAUDE.md and task-relevant documentation.
Read ${CLAUDE_PLUGIN_ROOT}/docs/WORKFLOW.md and its linked audit protocol.
The packaged runtime is ${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs.
Actual session ID: ${CLAUDE_SESSION_ID}. Treat an unexpanded placeholder as unavailable.
Request (may span multiple lines):
$ARGUMENTS

The user's command and full prompt may arrive in one message, including a pasted message that
Claude routes through the Skill tool. That explicit request authorizes loading this workflow; do
not ask the user to invoke it again or send the prompt separately. Follow the single-message entry
rules in the protocol. Do not recursively invoke this skill or open a nested Claude session.

Follow the feature sequence and every entry, recovery, audit and delivery gate in the protocol.
Use Agent with namespaced kordrun roles and resume actual worker IDs. This is a new task only in a
fresh conversation; loading this skill for that same request does not make the conversation stale.
For unrelated previous work, preserve the request and ask for /clear before work. Never interpret
request text as shell code. Use prepare then start with a UTF-8 prompt file, or resume an existing
record, then bind this actual session before delegation. Do not skip binding silently.
Use the packaged commit, test and ci skill files under ${CLAUDE_PLUGIN_ROOT}/skills/ as supporting
guidance when their stage is reached. They are instructions, not automatically granted permissions.
