G1 is fixed: a runtime ID with more than one activation (distinct SubagentStart hooks) is now `shared_runtime` even when only one dispatch uses it. I ran `node --test tests/profile-report.test.mjs`: 40 tests, 40 pass, 0 fail, so all the F002 tests pass and no older test failed. I did not edit any tests.

## `tools/workflow/audit-report.mjs`
- **`dispatchProfiles` (:620-627):** the comment now covers activations. The function takes two new parameters, `lifecycleEvents` and `lifecycleBindings`, which default to `events` and `bindings`.
- **Activation count (:648-661):**
  - `activationsOf(runtimeId)` counts distinct SubagentStart hooks for that agent ID in sessions bound to the task. It dedupes by `event_id`; a hook without one counts on its own.
  - It returns the larger of that count and the sum of `activations` over the export's agent rows for the ID.
  - It returns null when there is no runtime ID or the count is 0.
- **Attribution (:670-675):** more than one activation now also gives `shared_runtime`. The other rules (several dispatches, resumes, `not_joined`) are unchanged. Because the shared path already nulls the observed values, `requests` and `hook_configured`, and sets the comparisons to `unknown (shared runtime telemetry)`, these follow automatically.
- **Hook-sent values:** no change (D-44). The single non-resume dispatch keeps the original Agent call's values.
- **Notes (:717-719):**
  - When the ID has other dispatches, the existing "shared with" note is used.
  - Otherwise, with more than one activation: "N activations under one runtime ID (for example an automatic continuation); telemetry is reported once under Shared runtime telemetry, not split by activation or time".
  - When the dispatch is still attributable but has no activation evidence: "no lifecycle evidence; an automatic continuation cannot be ruled out" (D-45).
- **Dispatch items (:730):** new field `lifecycle_activations`.
- **Shared entries (:737-743):** an entry is emitted for an ID with several dispatches, any resume, or more than one activation, when at least one of its dispatches is in scope. Each entry has a new task-wide `activations` field. Requests and observed values still come from the windowed rows, counted once.
- **`SHARED_NOTE` (:587):** "one runtime row used by several dispatches, by a resume or by several activations (for example an automatic continuation); values are not split by dispatch, activation or time, and a recorded dispatch or result does not establish what ran".
- **Markdown:**
  - The section paragraph has a new sentence (:310) on several activations, such as an automatic continuation, being reported once and never split.
  - The shared-table intro (:337-339) now covers activations and says activations are task-wide while requests follow the export scope.
  - The table has a new "Activations" column (:340-341, cell at :345).
- **`exportReport` (:823-826):** passes `sources.events` and `sources.bindings` (unwindowed) as the lifecycle inputs. The windowed `events`, `bindings` and agent rows are unchanged.
- **Unchanged:** CSV, `--all`, `--saved`, the gating, profile and recorder behaviour. No dispatch record is created, and requests are never assigned to activations by timing.

## `plugin/docs/AUDIT.md` (report paragraph, :314-321)
One added passage, which covers:
- More than one activation (for example an automatic continuation with no dispatch record) makes the row `shared_runtime` even with a single dispatch, and hook-sent values stay with that dispatch.
- `lifecycle_activations` and the shared entry's `activations` are task-wide: the larger of the unwindowed bound-session count and the rows' activations. Requests and observed values follow the export window.
- A dispatch with no lifecycle evidence stays attributable, with the note that a continuation cannot be ruled out.

## Limitations
- The task-wide count sees only raw events available locally and the export's rows. In a follow-up export from a machine without the earlier raw events, the rows are windowed, so an earlier activation recorded only in a preserved session outside the window may not be counted.
- `agent_call_observed` still uses the windowed hook events, as before.
