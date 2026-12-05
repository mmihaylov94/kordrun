---
name: task
description: Run an explicitly requested audited feature workflow with independent agents, scoped verification and a reviewed PR.
disable-model-invocation: true
argument-hint: "[--branch <name>] [--base <ref>] <request> | docs/tasks/<task-id>"
---

Read the current project's AGENTS.md, CLAUDE.md and task-relevant documentation.
Read ${CLAUDE_PLUGIN_ROOT}/docs/WORKFLOW.md and its linked audit protocol.
The packaged runtime is ${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs.
Actual session ID: ${CLAUDE_SESSION_ID}. Treat an unexpanded placeholder as unavailable.
Request: $ARGUMENTS

Follow the feature sequence and every entry, recovery, audit and delivery gate in the protocol.
Use Agent with namespaced kordrun roles and resume actual worker IDs. This is a new task only in a
fresh conversation; otherwise preserve the request and ask for /clear before work. Never interpret
request text as shell code. Use prepare then start with a UTF-8 prompt file, or resume an existing
record, then bind this actual session before delegation. Do not skip binding silently.
Use the packaged commit, test and ci skill files under ${CLAUDE_PLUGIN_ROOT}/skills/ as supporting
guidance when their stage is reached. They are instructions, not automatically granted permissions.
