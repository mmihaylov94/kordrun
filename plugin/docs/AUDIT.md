# Task audit recorder



The coordinator uses this helper sequentially as the sole record writer for feature and bug tasks. It records observations; it does not
launch agents, approve work, run checks, query GitHub, clear context or change permissions.

## One record per transition

Save a UTF-8 JSON input under ignored .dayflow/ and invoke:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record docs/tasks/<task-id> --input .dayflow/record.json

Use dispatch before an actual call/resume, result when it returns, checkpoint at a phase/wave
transition or interruption, and delivery when its evidence exists. No extra checkpoint is needed
for every unchanged worker state. One immutable exact prompt/result pair is enough; reviews and
decisions link to it instead of copying the report again.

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
remain null until observed in the result. A named profile records the requested settings, not proof
of the resolved model. Resumes need an earlier finished assignment for that worker. Preserve every
new prompt/result pair, including partial, failed and cancelled assignments.

For replacement, include a nonempty reason, retain the logical worker ID and role, and use the new
runtime ID or null until known. A resume must supply the previously recorded runtime ID when known.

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

## Generated views and recovery

The helper generates agents/execution.md and status.md from the immutable records. Do not edit these
views directly. Rebuild them without appending another event:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record docs/tasks/<task-id> --render

On first use with handwritten views—including a new task's launcher-created status—explicitly pass
--adopt-legacy. Existing material is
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

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --compare docs/tasks/<task-id>/evidence/001-content.json

The comparison reports added, removed and changed paths. Exit 0 means unchanged content, 1 means
changed content and 2 means invalid/unreadable comparison evidence. The default fingerprint command
still prints the original hash. Manifests include the same tracked/nonignored files, link targets and
executable modes, excluding task audit records. Keep executable fixtures out of that exclusion.

The comparison does not decide which tests apply. Preserve the original command, scope, environment,
outcome and before/after hashes. For a reviewed unrelated prose delta, record the manifest comparison,
reviewer and reason the earlier checks remain valid. Do not change their original fingerprint or call
them newly executed. Instruction/configuration/test/fixture changes need affected checks; Markdown,
AGENTS.md and Claude instructions are not automatically harmless. Changed environment or files during
a run invalidates the relevant evidence. Failed or missing checks cannot be reused as passes.

At delivery, consult this evidence once. Do not repeat a successful suite just because a new stage
started or prose was corrected. Every newly published head still requires its applicable remote CI.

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
Use replacement with an explicit reason when the original worker cannot resume. Profiles are requested
settings unless telemetry observes them. No overlapping rounds or transitions with active workers.

For an interrupted open round use action continue with the same fields, current actual session and
another immutable prompt file (e.g. resume-002.md). Do not overwrite its start, finish it retroactively,
or invent an extra round. Reconcile unresolved dispatches from evidence before continuing.

Finish after workers join, with closure evidence containing dispositions, checks/review/doc outcomes,
remaining gates, repair count and what was actually delivered:

```json
{
  "type": "follow-up", "action": "finish", "follow_up_id": "F001",
  "outcome": "completed", "evidence_path": "follow-ups/F001/closure.md"
}
```

Other outcomes: blocked, cancelled. Finishing a round does not confer readiness/merge permission.
Delivery still needs its own evidence. Start clears stale delivery status even when no agent is needed.
A merged task cannot start another round; create a new linked task/branch. Dispatch IDs remain globally
unique within the parent. Every exact initial/resumed prompt and actual result is immutable and hashed;
link plans, questions/actual answers, decisions and changed evidence without repeating background.

Export the parent's cumulative report and the follow-up window separately:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report docs/tasks/<task-id>
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report docs/tasks/<task-id> --follow-up F001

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

An export must not overwrite an immutable referenced snapshot. Save versioned evidence when needed;
refreshing a mutable report preserves absent sessions and refuses incomplete overlapping capture.
