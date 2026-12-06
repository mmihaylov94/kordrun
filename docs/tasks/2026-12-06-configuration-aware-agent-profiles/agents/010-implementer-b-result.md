Implementer B's slice is finished. The report section and the protocol text are in place, and the scoped test `node --test tools/workflow/agent-audit.test.mjs` passes 41 of 41. I edited only my seven files; the other changes in the working tree belong to the other parallel workers (implementer A and the test writer).

## Report (`tools/workflow/audit-report.mjs`)

**When the section appears.** `agents.json` gets a top-level `dispatches` array and `summary.md` gets a "## Dispatch profiles" section only when at least one dispatch in scope carries `profile_evidence`. Otherwise nothing is added, so unconfigured and legacy exports have the same shape as before.

**Scope.**
- A single-task export covers all dispatches.
- `--follow-up` keeps only dispatches whose record sequence is after the round's start record and before its finish record (or the end, if the round is still open).
- `--all` and `exportSaved` never get the section.

**Left unchanged.** The preserved-snapshot return happens before the new code, so it is untouched. `snapshotWithHistory` does not merge dispatches; the section is rebuilt from `readTaskRecords` on every export. `readSnapshot` and `aggregateSaved` ignore the extra key. `savedRow` and the CSV columns are unchanged.

**When records fail verification.** A single-task export adds the note `dispatch profiles unavailable: task records failed verification (<first line, root replaced by <repository>>); run record --render to investigate` and leaves the section out. A follow-up export rethrows the error, as it does today.

**Imports.** I added only `readTaskRecords`, which already existed. I do not use `workerState`, and `profile_evidence` is read as plain data.

**Joining records to telemetry.** Each dispatch is matched to agent rows (`scope === 'agent'`) by runtime ID: the dispatch's own ID first, otherwise its result's. The PostToolUse(Agent) evidence counts only events from sessions bound to the task.

**Exact JSON shape of each `dispatches[]` entry:**
```
{ dispatch_id, worker_id, mode, role, record_sequence, runtime_id|null,
  profile_evidence: bool, legacy_profile: {model,effort}|null,
  config_record: n|null, configured: {model,effort,max_turns}|null,
  to_send: {model:{value,via}|null, effort:..., max_turns:...}|null,      // = profile_evidence.requested
  in_effect_from: "Dxxx"|null, in_effect: <same as to_send>|null,
  installed_definition_file: {model,effort,max_turns}|null,
  warnings: [...verbatim], reason: str|null, profile_change: [...]|null,
  hook_configured: {models:[], efforts:[]},
  sent: {models:[], efforts:[], agent_call_observed: bool},             // hook requested_*
  observed: {models:[], request_efforts:[], stop_hook_efforts:[], requests: n|null,
             requests_label: "observed requests; not proof of cap enforcement"},
  outcome: str|null, outcome_note: "partial (reported); cap reach not established by hooks"|null,
  comparisons: {sent_model, sent_effort, observed_model, observed_effort},
  notes: [...] }
```

**Comparison values:**
- **`sent_*` (fresh or replacement dispatch, compared with the prescribed value):**
  - `sent as prescribed`, `sent differs from prescribed`, or `not observed`.
  - A definition-supplied model gives `consistent (nothing sent)` when no model was sent.
  - A resume gives `not applicable (resume sends nothing)`.
- **`observed_model`:** `consistent (alias family)` when the observed ID contains `-<alias>-`, otherwise `differs`; `matches` or `differs` for a full model ID (exact comparison); `not comparable (inherit)`; or `not observed`.
- **`observed_effort`:** an exact comparison with the request effort (`matches`, `differs` or `not observed`). The stop-hook effort is shown separately and never merged in.

**Notes can include:**
- the hook-configured difference note;
- "runtime row shared with Dxxx";
- "runtime ID not recorded";
- the legacy label.

**Markdown.** The section is two tables: one with the columns from delta §2.6, and one with the comparisons plus warnings, reason and notes.

## Protocol text
- **`plugin/docs/WORKFLOW.md`:**
  - The old "not applied; installed value used" bullet is replaced.
  - A new "Dispatch profiles" subsection covers:
    - the order (run dispatch-profile, raise any `env.*` or lower-cap warning not yet shown, record as the gate, then call immediately);
    - exit codes, failure handling and the blocked case;
    - replacement made for another reason via `fresh_*`, and that repair limits are not reset;
    - what configured, requested and observed mean;
    - the turn-limit semantics;
    - the session-reload limitation, and that the parameter-over-definition behaviour is documented, not observed live.
  - The scheduling paragraph is adjusted to match.
- **`plugin/docs/AUDIT.md`:** profile_evidence rules for dispatch records, field meanings, legacy `profile`, the follow-up replacement wording, and a description of the report section.
- **`plugin/docs/FOLLOW_UP.md`:** the dispatch-profile flow, the replacement cost for legacy anchors, and the follow-up report scope.
- **The three skills:** the not-applied guidance is replaced with the short dispatch-profile procedure.

## Deviations
- `dispatchProfiles` is exported as a pure function, which may help the test writer.
- Dispatches in scope that have no evidence are still listed, with a `not applicable (no profile evidence)` comparison and the legacy label. I read "all dispatches" literally.
- For a resume, the Markdown "Sent (hook)" cell reads "nothing sent (resume)", so the original call's values are not repeated there. The JSON `sent` still holds the shared row's data.

## Limitations
- Beyond the scoped test, I only ran ad-hoc scripts in the scratchpad: synthetic records for fresh, resume, legacy and follow-up filtering, plus the corrupted-records path. The real check depends on implementer A's recorder accepting `profile_evidence`. Until then, a record that contains it fails verification and the export falls back to the note.
- For agent rows kept from earlier snapshots, "agent call observed" relies on row data (requested values or completed calls), because their raw events are gone.
- `tests/config-runtime.test.mjs` (RT-24 at :1135 and :1209) still expects "not applied; installed value used". That belongs to implementer A and the test writer.
- I did not run `npm run check`.

## Files
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\FOLLOW_UP.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\bug\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\follow-up\SKILL.md
