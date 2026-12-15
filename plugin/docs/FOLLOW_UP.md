# Follow-up execution

Use this path for bounded corrections or review feedback to an existing feature or bug task.
The parent task, accepted decisions and audit remain authoritative. New unrelated work uses task/bug.

## Entry and context

Accept `/kordrun:follow-up <task-dir>` (`docs/tasks/<task-id>`, or `<tasks.root>/<task-id>` when
configured) and the entire request in one message. In the same
original conversation the path may be omitted only when one task is unambiguous. Do not clear it.
Prefer resuming the original Claude conversation if it was closed. A new conversation can continue
from recorded evidence, but must label context reconstructed and unavailable workers replaced.
Context reuse does not guarantee a cache hit; report observed input/output/cache tokens separately.

1. Run runtime `resume <task-dir>`; it re-resolves configuration, so a committed configuration change
   appends a config-resolution record first and invalid configuration stops the round (WORKFLOW.md).
   Read task identity, latest checkpoint, worker ledger and relevant
   findings/decisions. Inspect current branch, dirty files, base and PR state/head. Do not switch/reset
   unrelated work or assume a saved PR status is current. No branch override: an open PR continues
   on the recorded branch. Merged work needs a new linked task/branch/PR; do not reopen its audit.
   For a closed unmerged PR, record the state and reopen only within the user's delivery intent.
2. Bind this actual parent session. Before delegation save the complete invoking user message at
   `follow-ups/F001/prompt.md` (next unused sequential ID). Record follow-up start per AUDIT.md.
   Save `context.md`: parent task/PR, observed head, dirty-file disposition, installed artifact/version,
   previous checkpoint, original runtime worker IDs, which are actually resumable, missing evidence,
   and repair rounds already spent on these findings (record the first `repair-round` of a set with
   `prior_rounds` and `prior_evidence_path` when earlier rounds are not in the records). Never rewrite
   task.json or earlier evidence.
   An interrupted active round uses continue with a new immutable prompt file; do not start a new
   round to erase history. Join/reconcile recorded workers first; do not invent completed results.
3. Coordinator writes a short `plan.md`: requested delta, finding IDs, acceptance, affected files,
   ownership and checks. Record actual questions/answers only for material gaps, plus agent choices
   separately. Do not ask the user to reconfirm settled decisions. Plans are numbered if revised.
   Architecture/scope expansion requires an explicit scope decision and the applicable full planning
   or bug diagnosis gates; record why. Ordinary feedback does not spawn planner and critic again.
4. Record this round's route before its first dispatch (WORKFLOW.md, Routes), with scope the follow-up ID:
   `lightweight` / `default` citing `follow-ups/Fnnn/prompt.md` unless the request contains `--full` or
   explicitly asks for the full workflow (`full` / `user-opt-in` with the verbatim quote). Batch it with the
   follow-up start and first dispatch where possible. Escalate with a trigger code and reason when one
   applies; the task's workflow (feature or bug) decides the lightweight roles. Once a task has any route
   record, the recorder refuses a follow-up's dispatches until that follow-up has its own route.

## Work, verification and review

- Resume the original implementer/test writer/reviewer by actual runtime ID using the available
  Claude resume mechanism (for example SendMessage to that completed agent). A new Agent call with
  the same name is not reuse. Use dispatch mode resume with that ID; retain the logical worker ID.
  If unavailable, record replacement with reason, runtime ID null until the result supplies it, and
  compact evidence handoff.
  A changed parent session alone is not proof workers survived. Before each `kordrun:` call run
  `dispatch-profile` and follow WORKFLOW.md, Dispatch profiles: record first, then call; a resume
  sends nothing, and a `replacement-required` decision is a replacement with its generated reason.
  In a configured task a worker whose anchor dispatch has no `profile_evidence` (recorded before the
  configuration was adopted, or by an older recorder) cannot be shown to honor the profile and is
  replaced, so the first follow-up after the upgrade costs a replacement per reused worker. A blocked
  role gets a checkpoint, not a dispatch. Keep requested/observed profiles separate. Do not replace
  agents to reset repair limits; profile-driven replacements do not reset them either, and neither does
  a new identity or session (rounds are recorded per finding set across scopes).
- Handoffs contain parent/round/plan links, changed facts/files, precise assignment, ownership,
  acceptance, previous evidence, blockers and join condition. Do not resend unchanged background.
- For a newly reported defect, establish reproduction/root cause before a fix; prefer an independent
  failing regression first. Record a concrete reason when a regression is impractical. Known review
  findings with sufficient evidence do not need a duplicate investigation. Apply bug-workflow gates.
- Parallelize settled, disjoint implementation and tests. At most three active agents/two implementers.
  Only one check runner uses shared build outputs. Join all writers before the stable verification
  wave; parallel read-only independent review/documentation drafting can share that snapshot.
- Reuse original passing verification only after manifest/environment comparison establishes its
  validity. Run affected checks once per stable snapshot. Changed instructions/config/tests need
  relevant checks. Do not rerun a whole suite solely for stage transitions or audit closure.
  In a version 2 configuration pass `--prior` the original round's last passing evidence to `verify run`
  (or `verify select`), so unchanged or neutral-only snapshots are reused or covered. A follow-up records `progress` events and waits
  the same way as the original task (phase changes and wait start/end only).
- Independent reviewer checks changed behavior, regressions and each finding's disposition, using
  actual test evidence. Resume that reviewer for targeted closure. Keep reviewer separate from the
  author. Choose roles needed for the delta; documentation-only work need not spawn a test writer.
  Record omitted phases with justification; no self-awarded independent review.
- Two repair rounds per set of findings, counting prior attempts at those findings (recorded as
  `repair-round` events across scopes, with `prior_rounds`/`prior_evidence_path` for earlier attempts). If
  exhausted, checkpoint with unresolved evidence and a user decision; a new follow-up command is not a
  reset. A third round needs the user's recorded authorization.

## Audit and delivery

Use the parent's common immutable records and increasing dispatch IDs; do not start a second worker
ledger. Keep exact worker prompts/results under `follow-ups/Fnnn/agents/`, plus plans, actual user
answers, decisions, findings/dispositions, immutable checks/review evidence and documentation results.
Hash evidence through recorder dispatch/result/delivery references. Keep old evidence unchanged.
Before returning, save and record the final report per [OUTCOMES.md](OUTCOMES.md) under this round's outcomes/ folder. Record follow-up finish (completed, blocked or cancelled) using that same report as
immutable closure evidence after joining workers; do not duplicate its text into a separate closure file. Completed means this round finished, not that CI passed, the task was accepted or PR merged.

Export both cumulative `report <task-dir>` and `report <task-dir> --follow-up Fnnn` after final worker
results and telemetry delivery. The latter is a provisional observed time-window breakdown, not exact
request-to-round attribution; see AUDIT.md. Keep its explicit cutoffs, missing coverage and snapshot
IDs. Preserve prior reports before refresh if referenced as immutable evidence. Never add cumulative
snapshots together or claim savings from requested profiles alone. The follow-up export's dispatch
profiles cover only dispatches recorded inside the round.

Reconcile documentation and all open items. Follow shared commit/CI guidance: scoped local checks,
commit/push recorded branch, update existing PR description around final behavior, await required CI
for the actual published head, report pending manual gates. No automatic merge. The explicit invocation
authorizes this delivery unless narrowed by the user. Do not make a new PR for an already open one.
Do not generate endless closure commits to record their own future CI: final PR checks remain remote.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

For an opted-in task (resume output `audit.storage` "central"), follow-up files go under `audit_dir/follow-ups/Fnnn/`
(the absolute `audit.audit_dir` from the resume output), never in the checkout. Records sync automatically; run
`runtime sync <task-dir>` before the final reply when the service is reachable, and `runtime sync status` to report anything
still pending.
<!-- /kordrun:central-audit -->
