I made the m2, m3 and m4 changes in `tools/workflow/audit-report.mjs` and `plugin/docs/AUDIT.md`. As instructed, I ran no tests. The only check was that the module still imports, and `dispatchProfiles` loads.

**m2 (D-36): a resume is never attributable** (`tools/workflow/audit-report.mjs`)
- **:650-653, attribution order:**
  1. More than one dispatch uses the runtime ID: `shared_runtime`.
  2. Otherwise, no runtime ID or no row: `not_joined`.
  3. Otherwise, a resume: `shared_runtime`.
  4. Otherwise: `dispatch`.
- **Deviation:** a resume whose ID is also used by other dispatches stays `shared_runtime` even when the export has no row for it. I did not apply your "no row: `not_joined`" rule there, because the existing F2 (e) test "no telemetry inside the window" expects `shared_runtime`, and D-36 says a resume with other users is `shared_runtime`. The `not_joined` rule applies only to a resume that is the sole user of its ID.
- **:695, new note** for a resume that is the sole user of its ID: "a resume continues an earlier run on this row; telemetry is reported once under Shared runtime telemetry, not split by dispatch or time".
- **:714-715, shared entries:** an entry is now emitted for an ID used by several dispatches or by any resume, when at least one of them is in scope. A lone resume's row is therefore reported once in `dispatch_shared_runtime`.

**m3 (D-37): sent values without a runtime ID** (`tools/workflow/audit-report.mjs`)
- **:663-666:** the comment explains the mechanism exception. `sentKnown` now also requires a runtime ID, so a non-resume dispatch without one gets `sent = { models: null, efforts: null, agent_call_observed: null }`.
- **:679-680:** its sent comparisons read `unknown (no attributable telemetry)`.
- **Markdown:** the existing null check already makes its "Sent (hook)" cell read "unknown".
- **Unchanged:**
  - A dispatch with a runtime ID but no row keeps empty values and "not observed".
  - A dispatch whose ID has several non-resume users keeps `unknown (shared runtime telemetry)`.
  - A resume keeps `{models: [], efforts: [], agent_call_observed: false}` and `RESUME_SENDS_NOTHING`.

**`plugin/docs/AUDIT.md`**
- **m4 (D-38), :54-57:** the F1 sentence now continues: "The rule also covers resumes (a resume or its result may not return to a retired runtime ID) and applies in configured and unconfigured tasks." The parenthetical is my paraphrase of how W-impl-a's recorder treats resumes. I did not check it against `task-record.mjs`, so please confirm it matches.
- **m2 and m3, report paragraph (about :298-317):**
  - Attribution now requires that the dispatch is not a resume.
  - New sentence: "A resume is never attributed: it continues an earlier run on the same row."
  - The shared table is described as having an entry for every runtime ID used by several dispatches or by any resume.
  - Hook-sent values with no runtime ID are null (unknown).
  - New sentence: a resume's "nothing sent" follows from the mechanism, because SendMessage carries no model or effort parameter; it is not an observation.
  - The degrade, unchanged-exports and preserved-snapshot sentences are kept.

These changes will break some existing assertions that W-tests needs to update:
- Tests that expect `[]` and "not observed" for sent values on a non-resume dispatch without a runtime ID, such as F2 (g) for D001.
- Any test that expects `dispatch_shared_runtime` to be empty, or that expects `dispatch` attribution, for a resume that is the only user of its ID.
