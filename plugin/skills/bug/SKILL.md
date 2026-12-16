---
name: bug
description: Run the Kordrun bug workflow when the user explicitly requests it, including a pasted /kordrun:bug with a multiline prompt. Not for ordinary coding requests or discussion of the workflow.
disable-model-invocation: false
argument-hint: "[--full] [--branch <name>] [--base <ref>] <request> | <task-dir> [follow-up request]"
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

Follow the protocol's lightweight bug sequence by default, and the full bug sequence only when the
request contains --full (keep it verbatim in the saved prompt) or explicitly asks for the full workflow, or
after a recorded escalation (trigger code and reason). Record the route before the first dispatch, batched
with the first checkpoint and dispatch (protocol, Routes); batch other events that are ready together.
Keep every entry, recovery, audit and delivery gate in the protocol.
Use Agent with namespaced kordrun roles and resume actual worker IDs. This is a new task only in a
fresh conversation; loading this skill for that same request does not make the conversation stale.
For unrelated previous work, preserve the request and ask for /clear before work. Never interpret
request text as shell code. Use prepare, save the prompt as a UTF-8 file under the scratch directory it
reports, then start with that file, or resume an existing record, then bind this actual session before
delegation. Do not skip binding silently. Read the configuration summary that start and resume print:
follow its guidance, bring blocked roles and lower-cap warnings to the user at clarification, and
report what remains unmigrated. Before every kordrun: Agent call or resume, run dispatch-profile,
raise unshown warnings, record the dispatch with its mode and profile_evidence, then immediately call
with exactly its agent_parameters (a resume sends nothing). A blocked role gets a checkpoint, not a
dispatch. Follow the protocol's Dispatch profiles section, including failure handling and turn limits.
For a configured task, record each user instruction that changes its configuration (local commit
only, fewer agents or turns, extra verification, a different agent model or effort) before acting on
it: save {pointer, value, evidence_path, quote}
(evidence_path the task-relative prompt or Q/A file, quote its exact words) in the scratch directory and
run runtime override <task-dir> --input <file>. Exit 1 means the configuration refuses it: tell the
user and keep the configured value. Exit 3 not-configured means the task has no configuration: follow
the instruction manually (local commit only means stop before any push or PR) and tell the user the
runtime did not record it. Exit 3 task-locked means another Kordrun command is writing to the
task: retry when it finishes, never act on the instruction unrecorded; never remove the lock yourself, and when the message says ownership cannot be checked, show it to the user and let the user confirm and remove the lock. Raise its blocked_roles like start's. A local-commit task ends at
its local commit with "committed locally; CI not run; not ready" (no push, PR, CI or ready).
Record progress events only at phase changes and wait start/end; declare a usage-limit pause, also after the
fact; check with runtime progress <task-dir>. A probable-stall is advice: Kordrun never stops a process.
At scoping run runtime routing <task-dir> (protocol, Project skills and specialist agents): give each worker only the path and purpose of the eligible project skills that fit its work, never a manual-only skill, and for a configured task with declared specialists use the selected specialist in the existing role slot (dispatch-profile --agent) or the built-in agent with its fallback reason. On resume reuse the recorded agent and skills. The regression test writer gets the compact four-part handoff and its repairs resume the same worker. Writers finish before formal verification; only the coordinator calls `verify run`, and findings go back as one `repair-round` record per round (protocol, Full feature workflow).
Use the packaged commit, test and ci skill files under ${CLAUDE_PLUGIN_ROOT}/skills/ as supporting
guidance when their stage is reached. They are instructions, not automatically granted permissions.

Before returning a completed, blocked or cancelled result, preserve the final outcome report and
record it as specified in ${CLAUDE_PLUGIN_ROOT}/docs/OUTCOMES.md; link the saved report in the reply.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

When the start or resume output contains `audit.storage` "central" (config version 3 `audit.storage` central), the
detailed bug audit lives in the machine-local sync store, not in the checkout. Write every task file (the report copy,
reproduction notes, agent prompts and results, evidence, outcome reports, recorder input) under the absolute
`audit.audit_dir` from that output, and scratch files under `audit.scratch_dir`; never create the task folder or any task
file in the checkout or repository. The task handle stays `<tasks.root>/<task-id>`; runtime commands sync automatically.
<!-- /kordrun:central-audit -->
