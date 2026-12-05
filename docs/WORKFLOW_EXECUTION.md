> Extraction note: this imported guide describes the existing Dayflow implementation. Agent definitions are inactive under `templates/dayflow/`. Generalized Kordrun setup is not implemented; see [README](../README.md) and [extraction notes](EXTRACTION.md).

# Reuse, parallel work and compact handoffs

This is the coordinator's execution protocol for both [feature and bug workflows](CLAUDE_WORKFLOW.md).
Read it once at task entry. Send each worker only its applicable instructions and compact assignment;
do not make every worker reread this guide or the whole task archive. These are Claude instructions,
not a Node scheduler or a guarantee of runtime enforcement.

## Reuse within one task

Create one instance per needed role/implementation slice and keep its returned runtime ID. Resume
that same instance for follow-ups: planner for finalization and plan corrections, investigator for
regression confirmation, implementer for repairs, test writer for verification, reviewer for fix
checks, and docs updater for substantive documentation corrections. An exact reviewed prose patch may be applied by the coordinator after the readers join. Keep each role's configured model/effort.

Use the runtime's supported resume mechanism with the actual returned ID. Current Claude Code uses
`SendMessage` with that ID as `to`; repeating an `Agent` call with the same `subagent_type` creates a
new instance. Dispatch independent workers before waiting for their results. Resume an idle worker
only after its previous assignment has finished; do not give one worker concurrent assignments.
Do not guess a handle from a role name or assume an ID survived a new session.

The critic must be independent of the planner, and the code reviewer independent of implementers
and test writers. Never recycle one of those workers into its own reviewer. Start each independent
review with requirements, the relevant diff/source and evidence, not the author's conversation.
Subsequent targeted review resumes that reviewer.

If resume is unavailable, the handle cannot be recovered, or the context is demonstrably stale,
record why and create a replacement with a compact recovery handoff. Link old and new identities;
do not relabel a replacement as a resume. A replacement or resume does not reset investigation/repair
limits or make a partial result a pass. Across tasks, use fresh instances and conversations. Do not
enable persistent memory, forks or model overrides as part of this protocol. Context reuse can avoid
rediscovery; cache hits and token savings must be measured, not assumed.

## Bound investigation and coordinator context

The coordinator routes decisions and joins evidence; it does not repeat each worker's discovery.
Read the current plan, concise findings and specific evidence needed for a decision. Hand off paths
and changed sections, not full manifests, logs, old task archives or repeated reports. Preserve the
exact complete brief/result in the audit even when the working handoff is shorter. Do not copy a
worker's report into plans, reviews and verification; use an index with its path and disposition.

For initial critique, budget at most 12 read/search tool calls and reserve turns for a findings
report. Prioritize requirement/data risks and the proposed verification; stop broad discovery once
there is enough evidence. Report unverified claims as gaps, not invented findings or a clean gate.
A disputed blocker or incomplete material finding may get one targeted continuation, at most five
further read/search calls, on the same agent. If it is still unresolved, checkpoint the blocker;
neither replacement nor a larger maxTurns resets this budget. These are instructions, not runtime
enforcement. Record budget exhaustion and any explicit user-authorized extension.

A complete draft can be the final plan when there are no material questions, changed facts or
missing acceptance criteria. Record that decision and reference that revision; do not dispatch an
unchanged finalization pass. Independent critique still applies. Resume the planner only for actual
answer/requirement changes or accepted critique that changes the plan.

Worker returns start with outcome, changed paths, check results, numbered findings/gaps and the next
needed action. Aim for about 250 words for routine progress or repair reports; evidence, a full plan,
substantive findings and exact proposed patches may need more. Never truncate the saved actual
result or hide a failure to meet a word target. Keep current decisions in the task index so the
coordinator need not reread every historical report at each phase.

## Design requirements for UI work

For an Android UI feature or UI bug, read only the applicable sections of docs/DESIGN.md and the
functional specification. The plan/handoff names those sections and binding decisions, the affected
states, and scoped design acceptance checks. Distinguish the approved target, implementation defaults
and current implementation; a pending redesign is not automatically a regression to fix in a bug task.
The existing planner, implementer, reviewer and dayflow-ui-review handle this; no extra role or stage.

Review actual screenshots and interactions for affected visual behavior, recording device/theme/text
size and evidence paths. Source review and unit tests cannot certify the appearance. Preserve approved
requirements when implementation disagrees; do not rewrite the guide merely to excuse a defect.
Update it for authorized design changes and record the decision. Tooling/backend-only tasks do not
load DESIGN.md unless the task specifically concerns it.

## Schedule by dependencies

Default to one implementer. Allow at most **three active subagents**, at most two of them implementers.
Use fewer when there is no useful independent work or the runtime has a lower limit. No nested agents.
The coordinator alone assigns ownership, integrates results and writes task records.

| Phase | Work that can overlap | Barrier before continuing |
| --- | --- | --- |
| Plan or diagnose | Unrelated read-only discovery when it has a concrete purpose | Feature answers, final plan and critique dispositions; for bugs, confirmed reproduction/cause and RED evidence before the fix plan |
| Implement | Implementer(s) plus test writer preparing cases from agreed interfaces; disjoint test files may be written when ownership is explicit | All writers finish, contracts agree and test writer checks integrated code |
| Verify and review | One check runner, independent code reviewer, and docs updater inspecting/drafting read-only | All results collected for the same stable content; missing check results are delivered to the reviewer |
| Repair and document | Resume owners for affected fixes; apply the exact reviewed prose patch after the read-only wave | Relevant checks and review cover the final integrated changes |
| Deliver | No outstanding worker may still change files | Existing audit, local verification, PR and CI gates |

Before each parallel group, use one checkpoint and the dispatch records to record dependencies, workers, read/write paths, check runner and join condition. Do not copy unchanged state into several reports. Ownership covers build/config files, fixtures and generated tracked files, not just product
source. Two writers cannot own the same file. A worker needing an unassigned file returns a request;
the coordinator waits for its current owner, then explicitly reassigns it. Never revert someone else's
edits to make a task easier. If work cannot be separated, serialize it and record a short reason.

Test preparation can overlap feature implementation only after interfaces/expected behavior are
settled. It is not verification of unfinished code. Do not read changing implementation files as a
stable snapshot; use the agreed contract and stable source references, then inspect integrated code.
Keep bug diagnosis, the original failing regression and its cause confirmation ahead of fix planning
and production edits. There is no speculative fix/test race in the bug workflow.

## Stable verification and review

After implementation and test-writing finish, stop **all non-audit writers**, capture the current
fingerprint plus one content manifest, base/current SHA, changed-file list and full diff (including untracked additions). Keep the manifest on disk; hand off its path rather than its complete contents.
Assign one check runner via `dayflow-test`. Choose one verification route for this snapshot: scoped checks or a justified full build. Do not run scoped tests, then the full host suite, then a build that executes those same tests by habit. An integration check may serve as verification when its recorded before/after fingerprint and manifest show stable source, the environment is unchanged and its scope satisfies the gate; retain its original evidence. Run code review and read-only documentation inspection
alongside it; reviewers may initially record checks as pending. The docs updater returns proposed
edits in its report during this phase, not working-tree edits. Do not run competing Gradle jobs or
let implementers run checks independently while another worker owns the check slot.

Wait for all three results before making fixes or applying docs. Send new check outcomes to the same
reviewer before closing its gate; no clean review may assume pending checks passed. Compare before/after
fingerprints. If non-audit content changed, invalidate affected evidence, identify the delta and rerun
or re-review it. A reviewer that inspected moving files cannot claim a stable review.

Resume the original implementer/test writer for affected repairs. If a repair changes an interface,
notify dependent workers and update the plan/decision before continuing. Resume the reviewer on the
actual changed diff and evidence. Apply the docs updater's draft only after the wave has joined;
confirm it still describes the final code. Consolidate all documentation feedback into one apply step. The coordinator may mechanically apply an exact independently reviewed prose patch; resume the docs worker for substantive corrections, not another unchanged review. Pure prose deltas may retain earlier behavior-check evidence
with an explicitly reviewed delta; executable workflow/config/instruction changes need their relevant
checks. Use the manifest comparison to enumerate the actual delta; retain original check hashes and record a reviewer/reason for reuse. Never mark failed, missing or moving-snapshot checks reusable. Do not rerun an unchanged suite for a stage transition, audit update or reviewed unrelated prose delta. Environment changes still matter. Follow `dayflow-test` and `dayflow-commit` freshness rules. Existing repair limits still apply.

## Compact assignment, complete history

Use `agents/NNN-role-prompt.md` as the **exact handoff sent**, for new calls and resumed messages alike.
Aim for roughly 200-400 words for an initial handoff; resumed deltas are usually shorter (50-200 words). Include more when correctness requires it.
Do not duplicate whole files, prior reports or transcripts. Supply precise paths/sections and include
only required facts; a link alone is not enough for a binding constraint. The worker must inspect the
source relevant to its verdict rather than treating a summary as proof.

~~~text
Assignment: <dispatch ID, role, logical worker, new/resume/replacement, phase>
Goal and done condition: <bounded outcome and acceptance criteria>
State: <branch, checkout, base/current revision, snapshot fingerprint or WRITING>
Decisions: <binding answers/constraints and relevant decision IDs>
Read: <specific plan revision, source files/symbols, diff and evidence paths>
Ownership: <allowed writes or READ ONLY; shared/config/generated files excluded or assigned>
Dependencies: <what is stable, what may change, parallel peers, join condition>
Checks: <assigned check slot and commands, or PREPARE ONLY / NO COMMANDS>
Delta since your last assignment: <changes, findings, decisions; omit on first call>
Return: <outcome, changed/read paths, actual checks, findings/gaps, next action>
~~~

On resume, send just this assignment's delta plus still-binding constraints. The worker reuses prior
knowledge, checks changed source and rereads anything made uncertain by compaction or changed guidance.
Do not repeatedly reread unchanged documents merely because a new stage started. Verify relevant
current code and permissions; retained context is not authority to ignore new instructions.

## Audit every dispatch, including resumes

Use the [task recorder](WORKFLOW_AUDIT_RECORDS.md) for each dispatch and result. It supplies the
recording timestamp, hashes the exact prompt/result references, and generates agents/execution.md
and status.md from immutable records. Recording time is not runtime start/finish time. Never estimate
or backdate a timestamp; retain unavailable identity/timing explicitly. Captured lifecycle/request
telemetry remains the source for observed runtime/model/effort/tokens.

Record the worker, mode, role/profile, ownership, snapshot and exact handoff path before dispatch;
record its actual returned ID and outcome/result afterward. On a resume, send only the delta and
still-binding constraints. One exact prompt/result pair is canonical; reviews, verification and
decisions link to it rather than duplicate its text. Checkpoint once at phase/wave transitions,
interruptions and delivery, not for each unchanged worker state. Each failed/partial call stays visible.

Only the coordinator writes shared records. Adoption of handwritten ledgers is explicit and preserves
legacy files; it never reconstructs old calls. Rebuild interrupted generated views from authoritative
records. Missing/changed referenced evidence must be investigated, not overwritten to make a check
pass. On recovery reconcile active entries with the runtime before replacing or reassigning workers.

Keep numbered plans, verbatim user prompts and clarification answers, findings/dispositions and
verification evidence. Save immutable check reports before referencing them from a machine record;
verification.md and delivery.md may be small indexes. A dispatch/stop/generated status does not prove
acceptance. Do not count summed parallel durations as task wall time or unknown lifecycle-only rows
as extra workers. Report source coverage and compare similar tasks before claiming savings.

Source checked 2026-12-03: [Claude subagent resume and parallel execution](https://code.claude.com/docs/en/sub-agents).
The coordinator-attribution bug task demonstrated worker reuse and overlapping verification; see its audit. The deletion and swipe-toggle tasks subsequently demonstrated reuse and parallel work, but coordinator overhead remained high. The newer critique, handoff and closure changes still need a live Claude task to establish actual savings.

## Close the task without rebuilding its history

Every new delivery record supplies an explicit open_items list, including [] when none remain.
Reconcile each completed gate against evidence; retain user review and missing CI/manual checks as
open. Delivery does not infer that a stage or green build satisfied unrelated gates. The recorder
keeps the original checkpoint in history while rendering the latest explicitly reconciled items.
Legacy delivery records without this list remain readable and are labelled unreconciled.

Export the in-session token snapshot after the last worker result and as late as practical before
commit. Record its cutoff and any remaining publication/CI work; it remains provisional. A later
post-session export may capture late events without another audit-only commit (retain it locally or
attach it to the PR). Never claim a SessionStart-to-last-event span is task duration: report the
chosen dispatch/result or publication boundaries and distinguish user waits and CI. Token reports
must separate input, output and cache reads/writes; unchanged role counts do not prove savings.
