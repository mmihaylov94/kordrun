# Task audit recorder



The coordinator uses this helper sequentially as the sole record writer for feature and bug tasks. It records observations; it does not
launch agents, approve work, run checks, query GitHub, clear context or change permissions.

## One record per transition

For Codex, [CODEX.md](CODEX.md) specifies how to bind and dispatch. Runtime bind
appends a `provider-session` event when the actual parent changes. Each Codex
dispatch uses the returned `codex_profile` in place of Claude profile fields.
Use a client that supplies CODEX_THREAD_ID. Only the current parent may mutate the audit.
The recorder adds `review_fingerprint` to Codex review dispatches. For a Codex ready
delivery with verification rules or manual acceptance requirements, pass `verification_path` relative to the task.
The recorder adds `verification_sha256` after checking the evidence. Both generated fields
are reserved for the runtime.
These additive records require an updated reader. Earlier records keep their format.

Save a UTF-8 JSON input under the ignored scratch directory reported by runtime prepare and invoke
(<task-dir> is docs/tasks/<task-id>, or <tasks.root>/<task-id> in a configured repository):

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record <task-dir> --input <scratch_dir>/record.json

Use dispatch before an actual call/resume, result when it returns, checkpoint at a phase/wave
transition or interruption, route before the first dispatch of each scope, and delivery when its
evidence exists. No extra checkpoint is needed for every unchanged worker state. One immutable exact
prompt/result pair is enough; reviews and decisions link to it instead of copying the report again.

Every write (single record or batch) runs under the task's write lock (see Configuration resolution
below). If another Kordrun command holds it, `record` exits 3 with `{"kind": "kordrun-precondition",
"code": "task-locked", ...}` and nothing is written; retry when it finishes. A single record therefore
can never land in the middle of a batch. The lock lives in git's worktree directory, so it is taken
inside a git checkout, which is always the case through the runtime and the recorder CLI. Only a direct
API call (`recordTask`) on a directory outside any git repository writes without the lock, as before;
no other checkout can share such a directory.

### Batched recording

Events that are ready at the same time go in one input file:

    { "type": "batch", "batch_id": "B001", "events": [ { "type": "route", ... }, { "type": "checkpoint", ... }, { "type": "dispatch", ... } ] }

- `batch_id` matches `B` followed by 3 to 6 digits and is sequential per task (B001, B002, ...).
  `events` holds 1 to 50 ordinary input events.
- Each event becomes its own record, in input order, with its own sequence, `recorded_at` and evidence
  hash, plus the envelope field `batch: {id, index, count, sha256}` (`index` counts from 1; `sha256` is the
  SHA-256 of the canonical JSON, with sorted keys, of the raw input `events` array). Single records keep
  their exact shape, without a `batch` field.
- All events are validated in order against the accumulated state (state rules, runtime identity,
  profile evidence, configured rules and route rules) before anything is written. One invalid event means
  nothing is written; the error names the batch and event number.
- Refused: a nested batch, runtime-only event types (config-resolution, task-override, progress-state)
  and the result of a dispatch recorded in the same batch (`batch-dispatch-result`): record the dispatch
  before the Agent call and its result later.
- Output: `{"kind": "kordrun-record-batch", "batch_id", "status", "appended": [record paths], "existing":
  [record paths]}`, exit 0. Retrying the same input is safe: when every event is already recorded with the
  same hash the status is `already-recorded` and nothing is appended; when an interrupted write left only a
  prefix the status is `completed-retry` and the remaining events are appended. A recorded ID with a
  different hash is `batch-conflict`, an interrupted prefix followed by other records is `batch-superseded`
  (record the rest under the next ID), and an ID that is neither recorded nor the next one is refused. These
  refusals exit 1 with the message on stderr.
- The ledger marks batched records with `batch B001 2/3`.

### Route

    {
      "type": "route", "scope": null, "route": "lightweight", "source": "default",
      "triggers": [], "reason": null, "evidence_path": "prompts/001.md", "quote": null
    }

`scope` is null (the task) before any follow-up starts and otherwise the active follow-up ID. `route` is
`lightweight` or `full`; `source` is `default` (lightweight only, no triggers, evidence a task prompt
`prompts/NNN.md` or the follow-up's own recorded prompt; every `prompts/NNN.md` is a task prompt saved by the
runtime, initial or resumed, so any of them is valid evidence), `user-opt-in` (full; `quote`, at most 200
characters, must occur verbatim in `evidence_path` with CRLF read as LF) or `escalation` (full; one or more
distinct `triggers` and a non-empty `reason`, at most 400 characters). Trigger codes: `scope-breadth`,
`ambiguity`, `risk-audit`, `risk-gate`, `risk-security`, `risk-config-contract`, `risk-public-interface`,
`repair-exhausted`, `reviewer-escalation` (WORKFLOW.md, Routes). `evidence_path` is hashed like other
evidence. The only valid second route in a scope is an escalation from lightweight to full; a third route
or a return to lightweight is refused.

The recorder enforces routes only when a record is written, never on replay. With the task's workflow
(passed by `runtime record` from task.json) and at least one route record in the task, a dispatch (new,
resume or replacement) in a lightweight scope is limited to the workflow's lightweight roles and refused
otherwise with "route lightweight: record an escalation to full before dispatching <role>", and a
follow-up without its own route refuses every dispatch ("record the follow-up route first"). Tasks without
route records or without a workflow stay unrestricted. The event changes no worker, follow-up or delivery
state. The generated status gains a `Route:` line per scope and the ledger `route` rows only when such
records exist; other views render byte-identically.

### Minimum runtime

Route records, batch envelope fields and schema 3 verification evidence are additive. Once a task holds
any of them, an older runtime cannot read the whole task: resume, render, report and token export refuse
it. Use the runtime version named in the user workflows guide, as for progress records.

The `repair-round` event, the dispatch `repair_round` and `review_areas` fields and the result
`review_coverage` field (issue #22) need a runtime whose `runtime help` lists `verify focused`; one such record
makes an older runtime fail verification for the whole task. The stricter `verify run --rerun` (it needs
`--reason`) also needs this runtime.

The dispatch `agent` and `skills` fields and the result `reported_application` field need a runtime whose
`runtime help` lists `routing`. One record with any of them makes an older runtime fail verification for the
whole task: resume, report, dispatch-profile (`task-invalid`) and the hook's profile lookup.

Records are exclusive numbered files under records/. The helper supplies recorded_at from the
process clock and hashes referenced evidence as sha256-utf8-lf-v1 (valid UTF-8 text with CRLF normalized to LF for hashing only). Files remain unchanged; ordinary text edits still fail validation, while Git newline conversion does not. That time is when the entry was saved, not the
agent's start/finish time. Use captured lifecycle hooks for runtime intervals. If recording is late,
say so in the evidence; never backdate it or manufacture missing history.

All paths below are relative to the task directory and must point to existing regular files inside
it. Save immutable evidence, such as agents/003-review-result.md or evidence/001-checks.md.
Do not reference a growing verification.md or delivery.md as immutable evidence: later appends would
correctly fail hash validation. Those documents can instead serve as concise indexes of evidence.

### Dispatch

    {
      "type": "dispatch",
      "dispatch_id": "D001",
      "worker_id": "W-investigator",
      "mode": "new",
      "role": "kordrun:bug-investigator",
      "runtime_id": null,
      "profile": { "model": "opus", "effort": "xhigh" },
      "phase": "diagnose",
      "group": "G1",
      "dependencies": [],
      "ownership": ["READ ONLY"],
      "snapshot": "<observed fingerprint or WRITING>",
      "prompt_path": "agents/001-investigator-prompt.md"
    }

Modes are new, resume and replacement. Reuse the actual worker/runtime identity; unknown runtime IDs
remain null until observed in the result. Resumes need an earlier finished assignment for that worker.
Preserve every new prompt/result pair, including partial, failed and cancelled assignments.

For replacement, include a nonempty reason, retain the logical worker ID and role, and use the new
runtime ID or null until known. A resume must supply the previously recorded runtime ID when known.
A replacement's result must carry its own runtime ID; the recorder keeps the worker's earlier runtime
IDs and refuses a result or replacement that reuses one (historical records stay readable). The rule
also covers resumes (a resume or its result may not return to a retired runtime ID) and applies in
configured and unconfigured tasks.

Run `runtime dispatch-profile` first (WORKFLOW.md, Dispatch profiles) and take `mode` from its output.
In a configured task a `kordrun:` dispatch must carry its `profile_evidence` verbatim instead of
`profile`; the two are mutually exclusive, and evidence is rejected on unconfigured tasks and other
roles. The recorder recomputes the evidence from the latest config-resolution record, the worker's
anchor (its latest new or replacement dispatch) and the installed definition files, so record
configured-task dispatches through the plugin runtime. It rejects a blocked role, a stale
`config_record`, a mismatched fragment and a mode that does not match the decision. When the decision
is `replacement-required` (a profile change, a legacy anchor, or refused reuse: unknown runtime ID or
another parent session), the replacement records the `reason` generated by dispatch-profile
verbatim; a replacement chosen for another reason keeps free text.
Recording is the gate: never record after the call, and give a recorded call that was never made a
`cancelled` result.
A blocked role gets a checkpoint quoting the diagnostic, not a dispatch record.

Evidence fields: `configured` (configured profile), `requested` (runtime-computed values to send, or
installed-definition-file values, each with `via`), `installed`, `warnings` (for example
`max_turns.installed-lower`) and, for a resume, `requested: null` with `in_effect_from` and
`in_effect` copied from the anchor; a profile-driven replacement adds `profile_change`. None of these
proves what the call sent or what ran; the hook and telemetry observe that. Historical dispatches keep
their legacy `profile` (coordinator-reported values, not proof of the resolved model) and are never
rewritten.

### Result

    {
      "type": "result",
      "dispatch_id": "D001",
      "runtime_id": "<actual returned ID>",
      "outcome": "completed",
      "result_path": "agents/001-investigator-result.md"
    }

Outcome is completed, partial, failed or cancelled. A completed call is not a passed acceptance gate.
Save actual results without rewriting them as a coordinator summary.

A READ ONLY review dispatch may carry `"review_areas": [{"id": "...", "description": "..."}]` (1 to 30 areas;
refused on writer dispatches). Its result then carries `"review_coverage": [{"area": "...", "status":
"covered|partial|not-covered", "note": "..."}]` listing exactly the requested areas; `partial` and
`not-covered` need a note. An area is outstanding when its latest status is not `covered` or its review
result had no coverage. A later re-review that covers it clears it. An area belongs to the delivery, identified by
its PR (`pr_url`), of the first published, ready or merged delivery record after the dispatch that requested it;
until then it is unbound and belongs to the next PR delivered. The head does not matter, so the area carries
forward across follow-ups, `continue`, worker replacements, sessions, escalations and new commits of that PR, and
only a later review result that reports it `covered` resolves it. Records without `review_areas` add nothing.

### Repair round

    {
      "type": "repair-round",
      "scope": null,
      "round": 1,
      "findings_path": "reviews/002-findings.md",
      "finding_ids": ["F1", "F2"],
      "findings_by_owner": { "W-impl": ["F1", "F2"] },
      "reviewer": "W-reviewer"
    }

`scope` is `null` for the task or a follow-up ID. Optional fields, omitted unless used (never null):
`prior_rounds`, `prior_evidence_path` (required when `prior_rounds` is above 0) and `authorization`
(`{"evidence_path": "...", "quote": "..."}`, only for a round beyond the budget). Consolidate
the findings by owner into one record, then resume only the owners and the reviewer.
Rules (new records only; replay never enforces):

- `findings_path` is hashed like other evidence. `findings_by_owner` names at least one owner, each with a
  non-empty subset of `finding_ids`, and every finding has an owner (`repair-owner-invalid:`).
- Rounds are counted per set of overlapping `finding_ids` across all scopes, plus `prior_rounds` declared on
  the first round of that set (with `prior_evidence_path`, an existing task file, required when above 0).
  Worker identity, mode, session, follow-up and escalation never reset the count, so a follow-up carrying the
  same findings continues the count. The budget is 2 rounds: more needs `authorization`
  (`repair-budget-exhausted:` otherwise), a verbatim quote from a recorded prompt, follow-up prompt or
  question/answer file, used once (`authorization-invalid:`). The authorization file is hashed only if cited as
  other evidence; it is not re-hashed on replay.
- Identical findings content to the latest overlapping round is refused (`repair-no-new-evidence:`). This
  check is advisory: any byte change to the findings file passes it, so a repeated failure without new evidence
  still needs the coordinator's checkpoint. The reviewer must not be an owner and must never have had a writer dispatch (`repair-reviewer-not-independent:`).
  A wrong round number or a second dispatch to one worker in a round is `repair-round-mismatch:`.
- A round stays open until a later overlapping round, an outcome or a delivery in its scope; checkpoints do not
  close it. A writer dispatch to an owner of an open round carries `repair_round` (`repair-round-required:`);
  it must match an open round naming that worker (`repair-round-mismatch:`). Each worker gets one dispatch per
  round, plus one replacement after a `failed` or `cancelled` result. A reviewer dispatch carrying
  `repair_round` must be READ ONLY.
- A `repair-exhausted` escalation in a scope with rounds but no round 2 is refused (`repair-not-exhausted:`).

status.md gains `## Repair rounds` (n/2, owners, reviewer, open or closed, findings link) and `## Review
coverage` only when such records exist; ledger detail appears only when the new fields are present.

### Agent, skills and reported application (optional fields)

Selection happens at scoping through `runtime routing` (WORKFLOW.md, Project skills and specialist agents).
A dispatch may carry the actual agent and the selected project skills; a result may carry what the worker
reported applying:

    "agent": { "source": "project", "name": "android-ui", "definition": ".claude/agents/android-ui.md",
               "definition_sha256": "<hex64>", "tags": ["compose"], "reason": null }
    "agent": { "source": "builtin", "name": "kordrun:implementer", "definition": null,
               "definition_sha256": null, "tags": [], "reason": "no-eligible-specialist" }
    "skills": [ { "name": "translate", "path": ".claude/skills/translate/SKILL.md",
                  "purpose": "<description, at most 200 characters>", "sha256": "<hex64>" } ]
    "reported_application": [ { "skill": "translate", "status": "applied", "note": null } ]

- `role` stays the logical role (`kordrun:implementer`) when a project agent fills the slot, so route
  limits, concurrency caps, worker identity and reviewer independence apply unchanged.
- `agent`, `project`: 1 to 8 `tags`; `reason` null or text of at most 400 characters. `builtin`: `name`
  equals `role`, 0 to 8 `tags`, and a required `reason` (a fallback code such as `no-eligible-specialist`,
  or text of at most 400 characters, for example a user instruction not to use a specialist).
- `skills`: 0 to 8 entries with unique names, `path` exactly `.claude/skills/<name>/SKILL.md` and `purpose`
  at most 200 characters. `[]` records "evaluated, none selected".
- `reported_application`: 1 to 8 entries, `status` `applied` or `not-applied`, `note` null or at most 200
  characters. Each skill must be in the dispatch's effective skills (inherited ones included). These
  entries are worker-reported and labelled so; they are not proof that a skill was used.

Absent means the same for both dispatch fields. On a new dispatch, an absent `agent` means the built-in role
agent and an absent `skills` means none. On a resume or a replacement, an absent field is inherited from the
worker's current values (those of its anchor, the latest new or replacement dispatch). A resume's present
field must canonically equal the worker's, and changing either needs a replacement. A replacement states new
values: a `builtin` agent returns a specialist worker to the built-in agent, and `skills: []` clears the
skills. A replacement that inherits a project agent whose definition has changed since it was recorded
restates `agent` with the current hash. Stored events omit
absent keys, so records without the new fields keep their exact stored shape.

Recorder rules apply to new events only, never on replay:

- A new or replacement dispatch with a `project` agent requires a configured task, the agent declared in
  `agents.specialists` for the bare role in the latest resolution, `tags` that are a subset of its declared
  tags with at least one overlap, and the definition currently tracked, unmodified, with a matching
  frontmatter `name`, a description that is present and not blank (otherwise it is refused as
  `description-missing`) and an equal `definition_sha256`. The profile evidence is recomputed against that
  definition (the dispatch's effective agent, inherited on a replacement; the anchor's recorded definition on a resume) instead of the built-in definition.
- `builtin` requires `name` equal to `role`.
- Each skill must currently be eligible (root `.claude/skills/<name>/SKILL.md`, tracked, unmodified, name
  and description present, not manual-only) with an equal `sha256`, and its `path` must occur in the
  dispatch prompt file. The invocation setting is read strictly and fails closed (WORKFLOW.md, Project
  skills and specialist agents): a manual-only skill is refused in every key form (plain, quoted, or with
  spaces before the colon), and a skill whose setting cannot be determined is refused as
  `manual-only-unparsed` ("its invocation setting cannot be determined"). That "only the path and purpose" reach the worker is protocol and is not otherwise
  enforced.
- A replacement may change agent or skills; when dispatch-profile decided `replacement-required`, the
  generated reason is still required verbatim.
- A resume is checked only for equality with the anchor; repository files are not re-checked, because they
  may legitimately change later (`runtime routing` lists such changes as advisory `drift`).
- A new or replacement dispatch whose effective agent is a `project` agent or whose effective skills are non-empty, recorded without
  the plugin runtime's repository checks is refused with "record dispatches with project agents or skills
  through the plugin runtime" (this includes the legacy recorder CLI).

Views render these fields only when present: the ledger dispatch detail adds `agent project:android-ui
(tags compose)`, `agent built-in (<reason>)` or `agent inherited from D003`, and `skills: translate`,
`skills: none selected` or `skills inherited from D003`; the result detail adds `applied: a; not applied: b
(worker-reported)`. The status worker table gains an `Agent` column (`project:<name>` or `built-in`) only
when some dispatch carries `agent`. `runtime report` adds a `routing` list to agents.json (dispatch, worker,
logical role, agent source and name, inherited-from IDs, skills, reported application, observed agent types
and `agent_match`: `match`, `differs` or `unknown` for shared or unjoined runtime IDs) and an "Agent routing
and skills" section to summary.md, only when some dispatch carries `agent`, `skills` or
`reported_application`. In a configured task the hook takes configured_* for a project agent from the
logical role's recorded profile only when that agent is declared as a specialist in exactly one role;
otherwise they stay null with the existing report note.

### Final outcome

Follow [OUTCOMES.md](OUTCOMES.md) before returning a task or follow-up result. Record the exact
numbered report with an `outcome` event (`follow_up_id`, `outcome`, `evidence_path`). This evidence
is hashed like worker results and linked in status; it does not change delivery or acceptance.
Historical records without this additive event remain valid and are not backfilled.

### Checkpoint

    {
      "type": "checkpoint",
      "stage": "verify",
      "summary": "Writers joined; independent checks and review are next.",
      "open_items": ["Run scoped checks", "Obtain independent review"],
      "next_action": "Dispatch the stable verification wave."
    }

The generated status includes the latest checkpoint and worker states. Keep task.json identity,
original prompts, plans, answers, decision dispositions and check evidence; generated status replaces
repeated prose bookkeeping, not those records.

### Delivery

    {
      "type": "delivery",
      "state": "local-complete",
      "open_items": ["Owner review and authorized publication"],
      "evidence_path": "evidence/002-local-verification.md"
    }

Other states are published, ready and merged. Remote states require head_sha, pr_url and immutable
evidence_path. These are reported observations, not live approvals. Only record ready after the
current-head check/acceptance rules in kordrun:ci have passed. Only record merged after explicit user
authorization and an observed merge. The helper itself grants neither permission.

A `ready` delivery of a PR is refused while an area of that PR, or an area not yet bound to a delivery, is
outstanding: `review-coverage-outstanding: <area> (<status> by <dispatch>), ... in the delivery of <pr_url>`. Areas
of another PR do not block it. status.md (Review coverage) and `verify stats` list, by the same rule, only the areas
outstanding for the latest delivery's PR (every unbound area before any delivery): areas still outstanding for an
earlier PR are not listed there, but the ready gate of that PR still enforces them. `verify stats` prints null when
the task records cannot be read or replayed.

### Verification coordination (issue #22)

Fixture-tested only; no live Dayflow or Claude acceptance. When the plugin runtime records a writer dispatch
(ownership not exactly `["READ ONLY"]`, including empty ownership) it injects liveness of `verify run`: a live
run refuses it with `verify-run-active: <run_dir> (<command>)`, and a run whose status cannot be determined with
`verify-run-status-unknown:`. For such a writer dispatch, single or in a batch, the runtime recorder also takes the
task's verify run admission lock (`evidence/verify-run.lock`, holder `"record"`) after every event is validated,
checks run liveness again under it and keeps it until the records are written. Immediately before writing, it
confirms that the lock is still its own, as verify run does before its claim (a defensive check for the known
stale-break limit in WORKFLOW.md); otherwise it refuses with `verify-run-admission:` and writes nothing. Such a
record creates the task's `evidence/` directory, which holds the lock, when it does not exist yet, also in an
unconfigured task. Writer-dispatch admission and verify
run admission are therefore mutually exclusive: a writer recorded first makes a later run refuse
`writer-dispatch-active` (a run that meets the held lock waits up to 60 s, then refuses `run-in-progress`), and a
run in admission makes the writer wait up to 2 s and then refuse with `verify-run-admission:` (exit 1, nothing
written; record it after the run publishes, or dispatch READ ONLY). A lock left by an ended recorder or run is
recovered as stale by the verify run rule. Lock order: the task write lock, then the admission lock; verify run
never takes the task write lock, so neither waits for the other in the opposite order. The runtime's own writer gate (`verify run`) fails closed: when the task records
cannot be read it refuses with a precondition instead of passing. At publication the runtime rechecks writers
and only sets `writer_dispatch_during_run` in the coordination file; it does not fail the evidence.
READ ONLY dispatches are never gated and never take the lock. The legacy recorder CLI and a direct `recordTask`
call without the runtime's injection skip both the check and the lock, and replay never applies them. Evidence additions under the task directory: `evidence/requests/NNNNNN.json` (one
entry per configured `verify run` or `verify focused` call, including joins and refusals),
`evidence/NNN-run/joins/<token>.json`, `evidence/NNN-coordination.json` (waits, reruns with their reasons,
invalidation) and, outside the task, the per-worktree `exclusive_group` locks in the git directory
(`kordrun/resource-locks`). See WORKFLOW.md (verify run).

Join all recorded workers before delivery. Record published before ready, and ready before merged,
using the same PR URL and source-head SHA. head_sha is the PR source head, not the merge commit.
Every new delivery input requires open_items: an explicit list of the actual remaining gates,
including [] when none remain. It replaces the latest checkpoint's displayed list while preserving
that checkpoint in immutable history. Remove an item only after inspecting its evidence; published
does not imply CI passed or user review finished. A later checkpoint may reconcile the list again.
Older records without open_items remain valid and render their earlier items as not reconciled at
delivery. They are never silently cleared or rewritten. Use the updated recorder to read new records;
older recorder versions do not recognize this additive field.

A closure commit cannot contain its own final hash or future CI. Before that commit, record the
already-observed publication and point to the PR as the authoritative place for final-head checks.
Put the subsequent SHA/check/readiness observation in the PR body and final response; do not make
another commit just to record the preceding commit's CI. A published snapshot must say this explicitly,
rather than leave an obsolete “push the closure commit” next action. Local-only work ends with
local-complete and its actual verification evidence.

### Configuration resolution (written only by the runtime)

Runtime start, resume when configuration changed or is adopted, and runtime override append this event. It is never
coordinator input: `record --input` rejects it with "Configuration evidence is written only by the
runtime."

    {
      "type": "config-resolution", "phase": "resume", "project_id": "<id>", "task_id": "<id>",
      "changed_sources": ["kordrun.config.json", "shared"], "note": null,
      "resolution_path": "config/001-resolution.json"
    }

phase is start, resume or override. changed_sources is empty at start and adoption, `["task-overrides"]`
for an override, and otherwise names the project file, the shared-defaults label and `task-overrides`
(a resume whose re-applied overrides resolve differently). resolution_path is `config/NNN-resolution.json`, with NNN
the record's ordinal among config-resolution records. The evidence file holds the loader's safe
resolution plus warnings; it never holds the raw configuration, an absolute path or a machine-local
value. Credential-shaped strings are replaced by `<redacted>` by the loader's resolution redaction
(docs/CONFIG_LOADER.md, Redaction). It is hashed like other evidence. Reading a task
verifies each file's hash and identity. The event changes no worker, follow-up or delivery state and
is valid during an active dispatch or after delivery. The generated status gains a `Configuration:`
line only when such records exist. Resume and override write the evidence and its records under an exclusive per-task
write lock kept in git's worktree directory (never in the task, never committed): a second writer exits 3 `task-locked`
and changes nothing. The lock records its owner's PID and process space (Linux: host, boot ID and PID namespace;
win32 and darwin: host and boot instant, 120 s tolerance). It is taken over, and reported, only when the caller is in the
same process space and the owner's process has exited; there is no age takeover. A takeover is serialized by an exclusive
claim file `<name>.lock.takeover` next to the lock; an existing claim also exits 3 `task-locked`. An older, malformed,
foreign-space or unverifiable lock exits 3 `task-locked` too, with a manual recovery in the message: remove the lock
(and the claim file if it exists) in `<git-dir>/kordrun/locks/` only when sure no Kordrun command is running on the task;
`<git-dir>` is the output of `git rev-parse --git-dir` (in a linked worktree `.git` is a file).

A failed resolution writes no record; its diagnostics are printed only. New runtime tasks also carry
`launch_arguments` ({slug, workflow, branch, base}; raw values or null) and, when configured,
`configuration` ({mode, file, project_id}) in task.json, which is written last. For a configured task it is
immutable: resume, bind and record stop if it changes. Tasks
without these records are reported as "configuration not recorded"; nothing is backfilled.

### Task override (written only by the runtime)

`runtime override <task-dir> --input <file>` (WORKFLOW.md, Task overrides) appends this event and then
a config-resolution record with phase override. `record --input` rejects it with "Task overrides are
written only by the runtime."

    {
      "type": "task-override", "override_id": "O001", "pointer": "/task/delivery_mode",
      "value": "local-commit", "source": "user-instruction", "evidence_path": "prompts/001.md",
      "quote_sha256": "<sha256 of the quote, CRLF normalized to LF>", "supersedes": null
    }

override_id is sequential per task. supersedes names the latest earlier override of the same pointer
(null for the first one and for the additive /task/extra_verification). evidence_path is the
task-relative file that contains the quoted instruction; it is hashed like other evidence, and a later
change to it stops every command with precondition `override-evidence-changed`. Every later resolution
re-applies the recorded overrides in record order after the launch arguments.

### Configured rules the recorder enforces (new records only)

Using the latest config-resolution record's effective values: a dispatch that would exceed
concurrency.max_active_agents or concurrency.max_implementers active workers is refused ("concurrency
cap: <n> active agents exceed max_active_agents <m>", likewise for implementers); in a local-commit task
only a local-complete delivery is accepted ("local-commit task: only local-complete delivery is
allowed"). Existing records are never re-checked on replay.

### Progress and progress-state

`progress` is an input-mode record: `type`, `phase`, optional `step`, `note` and `wait`. A wait has `kind`
(`command`, `device`, `agent`, `user`, `ci`, `usage-limit`), `action` (`start` or `end`) and optional `ref`
(a command ID or head SHA, never a session ID or agent ID). Record it only at a phase change and when a wait
starts or ends; a repeated record in the same phase without a wait is refused ("progress records are limited to
phase changes and wait start/end"). At most one wait is open per kind and ref. `expected_minutes` is accepted only
on a command or device start, `resets_at` only on a usage-limit start, and `started_at` only together with
`declared_after_fact: true`, which only a usage-limit start can carry (a pause noticed later).

`progress-state` is written only by the runtime (`runtime progress <task-dir> --record`, and `runtime resume` for tasks
that already hold progress records). `record --input` refuses it. It stores the state, reason code, interval,
`detected_after_fact`, `supersedes`, thresholds and collector availability. It never stores session IDs, agent IDs or
models. Older records are never edited; a later declaration appends a new state that supersedes the earlier one.
`status.md` and the audit report show only the last recorded state (not live) and render byte-identically for tasks
without these records. Older recorders cannot read tasks that contain progress records; see the minimum runtime in
the user workflows guide. Kordrun does not stop, signal or start processes.

## Generated views and recovery

The helper generates agents/execution.md and status.md from the immutable records. Do not edit these
views directly. Rebuild them without appending another event:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record <task-dir> --render

On first use with handwritten views—including an unconfigured bootstrap task's launcher-created
status—explicitly pass --adopt-legacy. Configured tasks start with generated views, and a historical
task adopting configuration at resume is backed up automatically. Existing material is
preserved under records/legacy/ and linked from the generated view. Adoption does not turn estimates
into observations or reconstruct earlier dispatches. Keep the legacy history available.

An entry can be saved even if later view generation is interrupted. Inspect records/ and use --render;
if an interrupted adoption left a handwritten view, repeat --adopt-legacy with --render. A matching
existing backup is retained.
do not retry a completed dispatch/result as a new event. Missing/changed referenced evidence, duplicate
identities, unsafe paths and inconsistent transitions are errors. Investigate them rather than edit
or delete old records to force a successful render. A stopped worker, generated status or green
validator never substitutes for review, test evidence or current-head CI.

## Reusing verification

Capture a manifest once for the stable verification wave, saving the JSON as UTF-8 in the task audit:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --manifest

After a change, compare that saved manifest with the current checkout:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --compare <task-dir>/evidence/001-content.json

The comparison reports added, removed and changed paths. Exit 0 means unchanged content, 1 means
changed content and 2 means invalid/unreadable comparison evidence. The default fingerprint command
still prints the original hash. Manifests include the same tracked/nonignored files, link targets and
executable modes, excluding task audit records (docs/tasks/, or exactly tasks.root in a configured
repository). Manifests made with different exclusions are not comparable. Keep executable fixtures
out of that exclusion.

The comparison does not decide which tests apply. Preserve the original command, scope, environment,
outcome and before/after hashes. For a reviewed unrelated prose delta, record the manifest comparison,
reviewer and reason the earlier checks remain valid. Do not change their original fingerprint or call
them newly executed. Instruction/configuration/test/fixture changes need affected checks; Markdown,
AGENTS.md and Claude instructions are not automatically harmless. Changed environment or files during
a run invalidates the relevant evidence. Failed or missing checks cannot be reused as passes.

At delivery, consult this evidence once. Do not repeat a successful suite just because a new stage
started or prose was corrected. Every newly published head still requires its applicable remote CI.

For a configured task, the verification evidence is an immutable `evidence/NNN-verification.json` in the
task directory, not a record type. It holds the content manifest and fingerprint, runner-reported
results, review-only results with reviewer, manual status (satisfied only with in-task evidence),
additional checks, and a `reuse` entry with the exact manifest `content_delta` when reusing earlier
checks. Check it with:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify check <task-dir> --evidence <file>

The check reports `current` or `stale` against the current content and resolved configuration (a
different platform is `platform-differs`), the verdict, pending manual and review-only items and the
evidence's sha256, which the result quotes. Exit 0 means current and passed, or current `review-only`
with every applicable review-only rule reviewed (never "verification passed"); 1 means stale, failed,
incomplete or unreviewed review-only; 2 invalid evidence (for example an absolute path or the
repository root in it); 3 a precondition. UTF-16 and BOM files from Windows PowerShell 5.1 redirection
are decoded, but capture through the Bash tool or PowerShell 7. The CI bundle references this file and
`ci-readiness` applies the same check. Records and generated views are unchanged.

Version 2 evidence (version 2 configurations) adds `route` (the select output), `prior`, `execution_context`,
`reused_results` and `device` (device acceptance cases and runs, each run with a fingerprint equal to the
evidence's content fingerprint; an optional `baseline_review: {reviewer, rationale}` lets a `none` or `targeted`
scope pass when no baseline exists, never when a shared-path change is observed). Where `device_acceptance.shared_paths`
is declared, `device: null` is checked like scope `none`. The check also reads `device_status` and reports
diagnostic codes such as `device.reuse-needs-review`, `device.environment-issue-required`,
`device.expansion-required`, `device.expansion-unverifiable`, `device.targeted-needs-case` and
`device.scope-needs-case`; the prior-evidence chain has a depth limit. A passed verdict still requires the device
status to allow it, and the exit codes above are otherwise unchanged. Version 1 evidence is read and checked as before.
These rules are fixture-tested only; no live acceptance is recorded.

`verify run` (WORKFLOW.md, verify run and ci wait) writes schema 3 evidence: version 2 plus an `execution`
section: `runner`, `shell_executable` (a label: `pwsh`, `powershell.exe`, `bash.exe` or `sh` (Linux
`/bin/sh`), never a path; null when nothing ran and no shell was found, like `shell_detail`), `started_at`, `finished_at`, `resumed`,
`run_dir` and per executed command `command_id`, `sequence`, `started_at`, `finished_at`, `duration_ms`,
`exit_status` (null on a timeout), `timed_out` and `stdout`/`stderr` entries (`path`, `sha256` of the committed
file with CRLF read as LF, `raw_sha256` and `bytes` of the raw output, `truncated` to the last 64 KiB, and
`withheld`). A withheld stream's file holds only `<withheld: leak check>`; on Windows any drive path left after
scrubbing withholds the stream (fail-closed). Each per-command result file (`evidence/NNN-run/NN-<id>.json`) also
carries `diagnostics`, the structured output digest described in WORKFLOW.md (counts, rounded duration, closed-set failure
categories and validated repository-relative locations only; no free text); `results[].counts` copies its `counts`, null for
older results. The schema is unchanged, older evidence stays valid, and the digest never decides a verdict. Evidence is read as
schema 3 only when it has an `execution` section. Scrubbing also turns the user name into `<user>` as a whole word (`runner` on hosted GitHub runners) and
redacts values of environment variables named like KEY, TOKEN, SECRET or PASSWORD anywhere. Its layout is
`evidence/NNN-content.json`, `evidence/NNN-run/` (`state.json`, which holds the owner's claim in `active`: the runner
PID, and while a command runs its child PID, then `phase: "publishing"` from the last command until the evidence is
written; a retry exits 3 `run-in-progress` while the owner or its command is alive, or `run-status-unknown` on Windows
when the process listing fails and its status cannot be determined; nothing is written then, and the task stays
refused while the Windows PowerShell `Get-CimInstance` listing keeps failing, with no override; per-command results and output
files), `evidence/verify-run.lock` only while one call is being admitted or is publishing its evidence, or while
the runtime recorder records a writer dispatch (removed before any command runs and again after publication; it is
never part of the evidence; a stale one is recovered under an exclusive `evidence/verify-run.lock.break`, which exists
only during that recovery; both can remain after a hard kill and are recovered by the next call once their holder has
ended), `evidence/NNN-after-content.json` only when content changed during the run (status
`changed-during-run`; that evidence never passes), and `evidence/NNN-verification.json` last. The environment variable
`KORDRUN_TEST_VERIFY_ADMISSION_HOLD` is test-only: when it names a path, verify run writes `<path>.<pid>.reached`
and pauses inside admission until `<path>` exists (at most 60 s); `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` is test-only in
the same way and pauses after the last command, before publication. Neither is set in real use. `verify check` and
`ci-readiness` read schema 3 wherever they read version 2, and refuse tampered output files
(`evidence.output-tampered`), results that do not match the execution entries, unordered timings, absolute
paths and leaks. The two-step device flow reuses every command only when both calls pass the same `--context`
file with tool versions; otherwise the route reports `tools-unrecorded` and the commands run again.
`ci wait` saves its observations under `evidence/ci/NNN/`: `poll-KKK/` only when the outputs changed (gh outputs,
stderr files, `bundle.json`, `readiness.json`) and `wait.json` last (`polls` with `poll_dir` or `same_as`,
`outcome`, `final_bundle`, `final_readiness`, `ready_observed_at`). A missing `wait.json` marks an interrupted
wait; a rerun starts a new NNN. The `gh` output is saved unscrubbed, as in the manual protocol. It writes no records. Both are fixture-tested only.

## Numbered follow-ups

Feature and bug tasks share this additive event type. Updated recorders read old records unchanged;
older recorders do not understand follow-up events. Keep all records in the parent's records/ directory.
The original task.json, prompts, outcomes and worker identities are not reset.

After runtime resume and bind, save the exact new user message at follow-ups/F001/prompt.md and record:

```json
{
  "type": "follow-up", "action": "start", "follow_up_id": "F001",
  "session_id": "<actual parent session>", "context_mode": "continued",
  "prompt_path": "follow-ups/F001/prompt.md"
}
```

IDs start at F001 and increase sequentially. continued means retained/resumed original conversation;
reconstructed means context was rebuilt from evidence. This does not certify cache hits or actual
agent reuse. Dispatch records still require each known runtime ID; missing IDs cannot claim reuse.
Use replacement with an explicit reason when the original worker cannot resume; dispatch-profile
decides this and supplies the reason. Recorded profile evidence is not an observation; telemetry
observes runtime settings. No overlapping rounds or transitions with active workers.

For an interrupted open round use action continue with the same fields, current actual session and
another immutable prompt file (e.g. resume-002.md). Do not overwrite its start, finish it retroactively,
or invent an extra round. Reconcile unresolved dispatches from evidence before continuing.

Save and record the final report per OUTCOMES.md, then finish after workers join, with that report containing dispositions, checks/review/doc outcomes,
remaining gates, repair count and what was actually delivered:

```json
{
  "type": "follow-up", "action": "finish", "follow_up_id": "F001",
  "outcome": "completed", "evidence_path": "follow-ups/F001/outcomes/001.md"
}
```

Other outcomes: blocked, cancelled. Finishing a round does not confer readiness/merge permission.
Delivery still needs its own evidence. Start clears stale delivery status even when no agent is needed.
A merged task cannot start another round; create a new linked task/branch. Dispatch IDs remain globally
unique within the parent. Every exact initial/resumed prompt and actual result is immutable and hashed;
link plans, questions/actual answers, decisions and changed evidence without repeating background.

Export the parent's cumulative report and the follow-up window separately:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report <task-dir>
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report <task-dir> --follow-up F001

The second writes JSON/CSV/Markdown under follow-ups/F001/metrics/. It selects telemetry with an
observed event timestamp in [recorded start, recorded finish), for explicitly bound sessions recorded
by start/continue. An open round uses the export time as its upper bound. Missing timestamps are
excluded and counted. Requests arriving late can appear on re-export using their original event time.
These are provisional observed-window tokens/durations, not exact request-to-follow-up attribution.
The entry request and calls crossing boundaries may be excluded or straddle phases; unrelated work
in the same session/window cannot be distinguished. Timing never assigns agent identity or task binding.
Recorded elapsed time includes waiting and is separate from active time/API time. Unknown fields stay
unavailable. The cumulative report includes all captured parent task observations. Do not sum successive
cumulative reports or present window totals as exact savings. Raw events remain unchanged.

When at least one exported dispatch carries `profile_evidence`, the task and follow-up exports add a
`dispatches` list and a `dispatch_shared_runtime` list to agents.json and a "Dispatch profiles"
section to summary.md; other exports are unchanged. A follow-up export lists only dispatches recorded
inside the round. Each entry shows configured, to-send (runtime-computed) and installed definition
file values beside hook-sent values, observed models, request effort, stop-hook effort, observed
requests (not proof of cap enforcement) and the outcome, with sent-vs-prescribed and
observed-vs-expected comparisons. Telemetry is attributed to a dispatch (`observation_attribution:
dispatch`) only when it is not a resume and its runtime ID belongs to no other dispatch in the whole
task, whatever the export scope. A resume is never attributed: it continues an earlier run on the
same row. An original call and its resumes share one runtime ID (`shared_runtime`): their observed
values are null (unknown) and their observed comparisons read `unknown (shared runtime telemetry)`,
while the row's values appear once, counted once, in `dispatch_shared_runtime` and a "Shared runtime
telemetry" table (an entry for every runtime ID used by several dispatches or by any resume).
Hook-sent values stay with the single new or replacement dispatch of that ID; with no runtime ID
they are null (unknown). A resume shows "nothing sent": this follows from the mechanism, because
SendMessage carries no model or effort parameter; it is not an observation. A dispatch without a
runtime ID or observed row is `not_joined` (`unknown (no attributable telemetry)`). A runtime ID
with more than one activation (distinct SubagentStart hooks, for example an automatic continuation
that has no dispatch record) is also `shared_runtime`, even with a single dispatch; hook-sent values
stay with that dispatch. Activations (`lifecycle_activations`, and `activations` in each shared entry)
are counted task-wide from the unwindowed bound-session events or the rows' activations, whichever
is larger, while requests and observed values follow the export window. In a follow-up export the
rows are windowed, so an activation outside the window that has no local raw events (for example
from another clone or machine) cannot be counted, and the dispatch may then stay attributable.
A dispatch with no lifecycle
evidence stays attributable with the note that an automatic continuation cannot be ruled out.
Telemetry is never split by timing, record order or lifecycle counts, and a recorded dispatch or result does not
establish what ran. If the task records fail verification, the task export omits the section with a
note. The CSV, --all and --saved exports are unchanged.
A preserved (immutable, referenced) snapshot keeps the `dispatches` section it was saved with; a new
export regenerates it from the current verified records.

An export must not overwrite an immutable referenced snapshot. Save versioned evidence when needed;
refreshing a mutable report preserves absent sessions and refuses incomplete overlapping capture.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

Projects opt in with the committed config version 3 `audit: {"storage": "central", "summary": true|false}`. The task
folder then lives in the machine-local sync store (`sync_dir` from `audit-central.json` or `KORDRUN_AUDIT_SYNC_HOME`), at
`<sync_dir>/projects/<project.id>/tree/<tasks.root>/<task-id>`; start and resume print it as the absolute `audit.audit_dir`.
Write every task file under `audit_dir`; the checkout gets at most the summary `<tasks.root>/<task-id>.md`. Bindings and
hook capture also stay in the store (or the registered user collector store).

Commands: `runtime sync <task-dir>` (upload now, ignoring backoff; clears a rejection), `runtime sync --all`,
`runtime sync status` (pending documents and requests, outbox batches, blocked files over 2 MiB, rejections; no network),
`runtime sync verify <task-dir>` (compare the service's document hashes with the local files; exit 1 when incomplete or
blocked), `runtime summary <task-dir> [--write]`. Writes sync automatically (2 s connect, 10 s total, with backoff); offline
work continues and uploads later. The generated views `status.md` and `agents/execution.md` are captured as they were at
sync time; records are authoritative. A task missing from this machine's store gives exit 3 `audit-task-not-local`; no
resolvable sync directory gives exit 3 `audit-sync-unavailable` with nothing written.

Sync results carry `status`, `category` (`synced`, `budget`, `busy`, `journal-busy`, `lock-unverifiable`, `lock-error`,
`backoff`, `rejected`, `not-configured`, `error`, or the request class `service-unreachable`, `connect-timeout`,
`request-timeout`, `tls-failed`, `network`, `http-5xx`), `progress`, `duration_ms`, and for busy or pending results a
top-level `reason`. A busy result always carries a `lock` report; among pending results only `journal-busy` does
(with `journal_busy: true`). A lock whose owner cannot be verified is `unverifiable`; one whose check was
skipped (runtime writes never run the process-table lookup) is `unverified`. A recovery that needed a bounded retry on a
sharing violation records `retry` in the lock report and `outbox_retry` for an acknowledged outbox file, even when it
succeeded. `runtime sync status` adds `consecutive_failures`, `last_attempt_at`, `last_category` and `locks`.
`runtime sync <task-dir>` and `runtime sync --all` accept `--deadline-seconds N` (1 to 3600): one overall deadline;
tasks not reached are listed with `not_reached: true`. `--all` runs the least recently attempted task first, with or
without the flag. A stuck lock whose
owner cannot be verified is removed with `runtime sync unlock <task-dir> --lock sync|journal (--token <t> | --identity <id>)`
(a live owner is refused; a recovery guard whose owner cannot be verified also blocks it). Locks, categories, the
launcher and the recovery steps are in docs/AUDIT_BACKEND.md. These sync locks are separate from the task write locks
described above and do not change them.
<!-- /kordrun:central-audit -->
