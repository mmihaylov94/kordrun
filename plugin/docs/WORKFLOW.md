# Shared execution protocol

This bootstrap uses origin, its advertised default branch, docs/tasks/, feat/ and bug/ prefixes.
It does not read kordrun.config.json. If that file exists, new tasks fail with a clear message;
complete configuration consumer integration before using configurable paths or policy. Existing bootstrap tasks
can resume with their recorded settings. Project guidance determines checks and manual acceptance.

## Entry and recovery

### One message is enough

Accept the command and its entire multiline prompt in one user message. This works through direct
slash-command dispatch or Claude's Skill tool when the command is part of pasted text. Require the
user's explicit request to run the task/bug/follow-up workflow; ordinary coding requests, documentation or
quoted examples are not authorization. Loading the skill does not require another confirmation.

Use the complete supplied arguments as the request. If arguments are empty or abbreviated during
routing, recover the full request from the invoking user message; never drop the lines after the
command or ask the user to paste text already supplied. A command without any request or existing
task needs a question for the missing scope, not a second invocation. Never invoke this skill again
or launch a nested Claude process to bootstrap it.

A leading docs/tasks/<task-id> selects an existing task. Any remaining text, including subsequent
lines, is follow-up scope for that task. Validate its branch/workflow with runtime resume, save the
exact new user message in the next numbered follow-up folder and use FOLLOW_UP.md for bounded
new instructions (read that file directly; do not recursively invoke another skill). A bare task path
resumes the next unfinished phase; it does not invent a follow-up request. Do not create a new task, overwrite the original prompt, or ignore follow-up text because
the previous delivery was finished. Keep the original task.json identity and runtime artifact; if
the installed artifact changed since the previous session, append its current version/hash as
session evidence instead of rewriting historical metadata.

### Context and runtime

A new task needs a fresh conversation. The user request, skill loading and startup discussion for
that same task count as one fresh entry, not prior work. A skill cannot clear its own context. If the
conversation contains unrelated previous work, preserve the request in an ignored scratch file, ask the user to /clear, then invoke
again with that file. Do not claim context was cleared. Do not use personal memory to replace the
current request, project instructions or audit. No global memory/permission setting is changed.

Resolve <plugin-root> from the invoking skill's substituted CLAUDE_PLUGIN_ROOT. Run packaged tools
by absolute path from the consuming project, never a project-relative tools/workflow path.
Use runtime prepare to ensure the two scratch paths are locally Git-ignored. This only appends
owned entries to Git's local exclude file; it does not change committed project configuration.
Save the exact prompt in .kordrun/prompt.md. Invoke runtime start <slug> --prompt-file <file>
--workflow feature|bug, forwarding explicit --branch/--base safely as separate arguments.
No --branch means a new branch. Existing named branches are reused with fetch/fast-forward only.
No stash, reset, forced switch, default-branch work or inferred branch reuse. Concurrent work uses
a separate worktree. A conflicting occupied branch is a blocker.

For an existing task use runtime resume <task-dir> --workflow feature|bug. It verifies the recorded
branch, workflow, runtime and audit integrity. Resume the next unfinished phase, not a new task.
Bind the actual substituted Claude session with runtime bind <task-dir> --session <actual-id>
before delegation. Never invent a session ID. This opts only that session into lifecycle capture.
Registration uses an existing compatible collector store when available; no receiver/service is
installed or started. Missing telemetry remains unavailable. Runtime report exports observed data.

## Audit and scheduling

Read AUDIT.md for record schemas. The coordinator is the sole audit writer. Use runtime record (with --adopt-legacy on the first record to preserve the launcher status) for
machine-timestamped dispatch, result, checkpoint and delivery events. Save each exact initial/resumed
brief and actual report once; link rather than duplicate. Keep original prompts, numbered plan
revisions, actual questions/options/answers, decisions, findings and verification under docs/tasks/.
Record user decisions separately from agent choices. Never infer consent from silence. Redact secrets
with a reason. No hidden chain-of-thought, fabricated calls, effective profiles, timing or tokens.

Resume actual same-task worker IDs; a new agent with the same role name is not reuse. Use named
kordrun agents with their own model/effort. Observe runtime settings separately from requested ones.
Keep critic and reviewer independent. If an API cannot resume/parallelize or select a profile,
record the fallback; preserve the gates. Three active agents maximum, two implementers maximum.
Every handoff identifies task/plan, changed facts/files, ownership, acceptance, evidence, blockers
and join condition. Do not resend unchanged background or reload unrelated specifications.

## Feature workflow

1. Planner drafts goal, exclusions, acceptance criteria, code map, ownership and checks.
2. Ask one compact batch of material questions; record actual answers. Continue independent work.
3. Finalize by reference if nothing material changed; otherwise resume the same planner.
4. Independent critic reviews once. Accept/reject/defer each finding with reasons and evidence.
   Resume planner for material corrections; targeted critic follow-up only for disputed blockers.
5. Implementer and test writer overlap only with disjoint ownership and settled interfaces.
   Writers do not run shared checks concurrently. Join, then finish integrated test coverage.
6. Freeze non-audit writes; capture runtime fingerprint --manifest. In parallel use one check runner,
   independent code reviewer and read-only documentation drafter. Join before any fixes. Give actual
   test results to the reviewer before closing its gate.
7. Resume original owners for fixes and same reviewer for targeted re-review. At most two repair
   rounds; unresolved blockers produce a checkpoint, not a replacement agent to reset the limit.
8. Apply consolidated exact reviewed prose changes. Substantive documentation/instruction changes
   return through affected verification/review. Inspect the final diff and reconcile all open items.
9. Use commit and CI guidance. Wait for every worker. Never merge automatically.

## Bug workflow

First use the bug investigator to reproduce and identify root cause with concrete evidence.
Prefer an independent test writer's failing regression before planning the fix. Record an explicit
reason if a regression test is impractical. Symptoms or a hypothesis do not establish root cause.
If unconfirmed, stop with diagnosis evidence and the missing information. Do not speculate a fix.
Then write a short fix plan tied to the cause; no routine feature planner/critic cycle. Use independent
implementation, testing, review and documentation with the same audit and scheduling rules above.
A substantial architectural redesign requires an explicit scope decision before proceeding.

## Follow-up workflow

For bounded corrections to an existing task, read FOLLOW_UP.md. Continue the same conversation and
actual worker IDs when available, preserve the original audit, and record a numbered follow-up.
Use a short coordinator plan with conditional diagnosis/planning, targeted independent review and
valid scoped checks. A reconstructed session records replacement agents and unavailable context.

## Verification and delivery

Use the current repository's tests/build/CI and design guidance. UI changes require the affected
visual/device/browser acceptance; unit tests do not establish usability. Capture command, cwd,
environment, before/after content manifest, exit status, coverage and limitations. Failed/no-tests-found
or unavailable required checks are never PASS. One justified scoped or full route per stable snapshot.
Reuse checks only after inspecting manifest delta and environment; instruction/config changes are
not automatically prose-only. No second full suite just for stage transitions or audit closure.

An explicit request to run /kordrun:task, /kordrun:bug or /kordrun:follow-up (direct or routed from pasted text)
authorizes verified branch commit, push and PR
unless the user narrows delivery. A standalone coding request does not. Local checks precede commit;
remote CI follows push. Never weaken project gates, change Git identity, force-push or bypass hooks.
Keep pending manual acceptance visible; it blocks readiness. Missing token observations do not erase
verification gates. Report their coverage limits and export runtime report before delivery.


Projects still enabling legacy agent-audit.mjs hooks (including Dayflow) keep their existing workflow
until explicit migration. Kordrun refuses new task entry/binding there and suppresses its own hook
capture, preventing duplicate events. User-level discovery does not automatically migrate a project.
