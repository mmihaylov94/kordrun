---
name: dayflow-task
description: Coordinate an audited Dayflow development task through planning, clarification, critique, implementation, tests, review, docs and a feature PR. Use for an explicitly requested full workflow or an existing task record.
argument-hint: "[--branch <name>] [--base <ref>] <task description> | docs/tasks/<task-id>"
---

# Audited task coordinator

Read AGENTS.md, docs/CLAUDE_WORKFLOW.md and the coordinator protocol in docs/WORKFLOW_EXECUTION.md.
Interpret $ARGUMENTS as an existing task directory or
new task text with optional --branch/--base; do not treat options as shell code.
You coordinate; the specialized agents perform their assigned work. Create named agents with the
Agent tool, then resume their returned runtime IDs for same-task follow-ups (current Claude uses
SendMessage). A new call with the same role name is not reuse. Keep critic and reviewer independent;
do not replace their verdicts with your own.

## Entry and continuity

- New task: use the fresh-session launcher from a terminal outside Claude. A skill cannot erase its own
  conversation. If invoked in an old conversation for a new task, preserve the new prompt first and
  tell the user to run `/clear`, then invoke this skill with that record. Do not claim context was cleared.
- Existing record: read task.json, status.md, prompts, latest plan, clarifications and decisions.
  Confirm branch/base and working-tree changes match the record. Resume the next unfinished stage,
  not a new task. Unfinished existing work is not automatically disposable.
- For a new task in a fresh extension conversation (or after `/clear`), save the exact new request
  in a UTF-8 prompt file under ignored .dayflow/. Run the launcher with a unique slug, --prompt-file,
  --no-launch and supplied --branch/--base options. Pass arguments safely; never interpolate prompt
  text as shell commands. This uses the same branch checks as terminal entry without nesting Claude.
  A skill cannot prove or clear its own context: if freshness is uncertain, preserve the request and
  ask for a new conversation first. Do not fabricate a session ID for the extension.
- No --branch creates a new feat/YYYY-MM-DD-slug from origin/main (or --base). --branch explicitly
  reuses that local/origin branch, or creates it if missing. Never infer reuse from the current branch.
  Existing branches cannot also take --base. Fetch/fast-forward only, no reset, stash or forced switch.
  Use a separate worktree for concurrent work; do not override an occupied branch check.
- Resume by record path without new branch/base options. Verify workflow matches this entrypoint;
  legacy feature records without workflow remain valid. The recorded branch is immutable.
  A new task on a reused branch still gets a fresh conversation and separate audit.
- Append every later user instruction to the next prompts/NNN.md before acting on it. Store verbatim
  questions and actual user answers in clarifications.md, with pending/answered status and timestamps.
  Never turn silence, a recommendation or an agent assumption into an answer.
- Read only the records relevant to this task. Auto-memory is disabled; repository guidance and
  explicit records supply continuity. Global/managed instructions still apply.

## Execution measurements

After task initialization and before the first delegation, bind this actual session with:
`node tools/workflow/agent-audit.mjs bind <task-dir> --session "${CLAUDE_SESSION_ID}"`.
Use the supported substituted session ID; if it is unavailable, record the gap rather than invent one.
Repeat binding on same-task recovery in a new session. Never rebind a session to a different task.
See docs/AGENT_AUDIT.md for token capture setup. Hooks record lifecycle metadata automatically;
per-request tokens need the installed background collector (Claude restarted after telemetry setup)
or the manual local receiver started before Claude.
Do not start a receiver, install the collector or change global settings from inside a task.
Before delivery export `node tools/workflow/audit-report.mjs <task-dir>`. Preserve missing/partial
capture warnings; do not substitute Agent-result final-request tokens for cumulative usage.
After capture stops, a later final export can include buffered/final requests; in-session exports
are provisional. Metrics supplement exact briefs/reports and never replace them.

## Sequence and parallel waves

Use compact assignments and the recorder in docs/WORKFLOW_AUDIT_RECORDS.md throughout. Preserve one exact prompt/result pair per dispatch and link it from other records; do not copy the report into multiple files. Preserve
role profiles. At most three active agents, at most two implementers; dispatch independent work
before waiting. If parallel execution/resume is unavailable, record the fallback and retain all gates.

1. **Draft:** start dayflow-planner with the relevant prompt, code map and requirements. Save its
   actual runtime ID and output as plans/001-draft.md. Save every exact brief and returned report.
2. **Clarify:** ask one compact batch of material questions via AskUserQuestion (chat if unavailable).
   Record exact questions/options and actual answers. Work independently where possible; wait on
   decisions affecting scope/data/UX. If no questions are needed, record that explicitly.
3. **Finalize:** when the draft is already complete and no material answers/facts changed, record it as final by reference. Otherwise resume the same planner with answers and changed facts, not a full repeated brief.
   Save a new numbered revision only when the plan changes; otherwise record its final reference. Record bounded implementation choices in decisions.md. Honor requested
   plan approval; do not ask for approval simply to repeat already authorized work.
4. **Critique:** start an independent dayflow-plan-critic on the finalized revision with the bounded investigation/report budget in WORKFLOW_EXECUTION.md. Save its findings
   and give each an accept/reject/defer disposition with evidence. Resume the planner for needed plan
   corrections, preserving revisions; explain rejected findings. One critique pass by default, with
   a targeted follow-up to the same critic only for disputed blockers. Resolve before implementation.
5. **Implement and prepare tests:** assign disjoint ownership, settled interfaces and a join condition.
   Start dayflow-implementer (one by default, two only for independent slices) and dayflow-test-writer
   in parallel when useful. The test writer designs cases and may write separately owned tests against
   the settled contract; it does not run checks while files are changing. Otherwise serialize with a
   reason. Once writers finish, resume the test writer to inspect integrated code and finish tests.
   Reuse an adequate stable integration check in the verification wave instead of automatically rerunning it. An implementer fixes product bugs. No new tests warranted requires a reason, not a skipped gate.
6. **Verify and review:** freeze non-audit writes and record a fingerprint/content manifest/full diff/new-file list.
   In parallel, have the test writer run dayflow-test, start an independent dayflow-code-reviewer,
   and have dayflow-docs-updater inspect/draft READ ONLY. Assign only one check runner; serialize Gradle.
   Join all results before edits. Send actual check results to the same reviewer before closing its
   gate. A changed snapshot invalidates affected checks/review; never infer that pending checks passed.
7. **Repair:** resume the original implementer/test writer for findings within their ownership.
   Record every disposition. Rerun affected checks on stable content and resume the same reviewer for
   targeted verification. At most two repair rounds; unresolved blockers leave a checkpoint and a
   precise question/blocker. Do not reset the limit by replacing an agent. Optional nits need not block.
8. **Document:** consolidate feedback once after the read-only wave. The coordinator may apply an exact independently reviewed prose patch to assigned docs; resume the docs updater for substantive corrections. Review the actual diff against final behavior. Record a pure-prose delta when retaining earlier
   check evidence; workflow/config/behavior changes return through affected checks and review.
9. **Deliver:** wait for all workers and verify the complete audit, then use dayflow-commit and dayflow-ci.
   Explicit full workflow invocation authorizes verified task-branch commit/push/PR to main unless
   narrower instructions apply. Never merge. A standalone coding request does not authorize publication.

## Audit and checkpoints

Use the record layout and task-record.mjs: machine-timestamp every dispatch/result and preserve its evidence hash. Checkpoint once per phase/wave transition, interruption and delivery; generated status derives worker states from records. Do not manually rewrite unchanged status at each handoff or estimate recording/runtime times. Preserve exact prompt/result pairs
for resumed messages as well as initial calls. Worker reports never edit these shared records directly.
Preserve numbered plans, prompts, agent briefs/reports and reviews once written; corrections are new
entries. Timestamp decisions and identify user decisions versus agent choices.
Record each assigned role's configured model/effort and any observed runtime override; do not claim
an effective model you could not verify. Do not override named agent profiles with the coordinator's
model/effort by default. Record outcomes and concise reasons, not hidden chain-of-thought, secrets or
raw credential logs.
If a record is redacted, mark the redaction and reason without repeating the secret.
A subagent hitting maxTurns has a partial result, not a pass. Do not automatically resume it endlessly.
No nested agent trees, background memory mining or automatic tooling retrospectives after each task.
