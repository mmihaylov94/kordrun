---
name: follow-up
description: Continue a Kordrun task or bug when the user explicitly requests /kordrun:follow-up, including a pasted command with a multiline prompt. Reuse available agents and preserve the original audit. Not for ordinary discussion or unrelated new tasks.
disable-model-invocation: false
argument-hint: "[--full] [<task-dir>] <follow-up request>"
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
For a configured task, a follow-up instruction that changes configuration (local commit only, fewer
agents or turns, extra verification, a different agent model or effort) is recorded with runtime
override <task-dir> --input <file> from its saved prompt before acting on it; a local-commit task ends
with "committed locally; CI not run; not ready". Exit 3 not-configured means the task has no
configuration: follow the instruction manually (local commit only means stop before any push or PR)
and tell the user the runtime did not record it. Exit 3 task-locked means another Kordrun command
is writing to the task: retry when it finishes, never act on the instruction unrecorded; never remove the lock yourself, and when the message says ownership cannot be checked, show it to the user and let the user confirm and remove the lock.
Follow the shorter continuation sequence. Record this round's route before its first dispatch: lightweight
by default (citing its follow-up prompt), full only with --full, an explicit request for the full workflow
or a recorded escalation; a full planner/critic cycle is conditional, not routine.
Resume actual worker IDs when available in this parent session, with compact changed-facts handoffs.
Preserve independent review, required checks, exact prompt/result evidence and delivery gates.
Run runtime routing <task-dir> before this round's first dispatch: resumed workers reuse their recorded agent and skills (omit the fields or restate them exactly), and new workers get only the path and purpose of fitting eligible skills and the selected specialist or built-in agent (protocol, Project skills and specialist agents).
Read the packaged test, commit and ci guidance when needed. Never merge automatically.
Record progress only at phase changes and wait start/end, declare usage-limit pauses (also after the fact) and
check with runtime progress <task-dir>; Kordrun never stops a process.

Before returning a completed, blocked or cancelled result, preserve the final outcome report and
record it as specified in ${CLAUDE_PLUGIN_ROOT}/docs/OUTCOMES.md; link the saved report in the reply.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

When `runtime resume` prints `audit.storage` "central", the task and its follow-ups live in the sync store. Write the
follow-up prompt, agent files, evidence and outcome reports under `audit_dir/follow-ups/Fnnn/` (the absolute `audit.audit_dir`
from the resume output), never in the checkout or repository. A task missing from this machine's store gives exit 3
`audit-task-not-local` (cross-machine resume is not supported until step 13).
<!-- /kordrun:central-audit -->
