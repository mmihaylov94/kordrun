Actual result of D029 (W-impl-a repair round 2 continuation), as returned in the completion notification (harness
entities `&lt;`/`&gt;` restored to `<`/`>`). Usage reported: 2 tool uses, 156109 ms (this run).

---

All seven of my rows in repair round 2 are fixed, and the scoped tests pass with nothing failing or skipped. Nothing was committed or pushed, and I edited no file outside my ownership this round.

## Findings

**R2-1: evidence left by a killed process (`config/NNN-resolution.json` that no record references).**
- Fix in `tools/workflow/task-record.mjs:883-905` (`writeNewEvidence`):
  - If the leftover file has the same bytes, it is reused.
  - If the bytes differ, the file is renamed to `config/NNN-resolution.orphaned-<k>.json` (lowest free k from 1 to 999). The bytes are kept, and nothing is deleted or overwritten. If all 999 names are taken, it stops with an error.
- Both writers use it:
  - `appendConfigResolution` at `:852`, returning `setAside` at `:866`.
  - `appendTaskOverride` at `:932`, returning it at `:949`.
- The existing hash and ordinal checks are unchanged. The renamed file is never referenced and the recorder never lists `config/`, so those checks pass with it present.
- The user is told about a set-aside file:
  - `tools/workflow/plugin-runtime.mjs:441` builds a note, which resume adds at `:417` (append) and `:435` (adoption).
  - The override output gains `set_aside_evidence` at `:635`.
- Test OV-22 (`tests/override-runtime.test.mjs:519-568`):
  - It creates a real kill state: a test-only preload calls `process.exit(137)` when record `000003.json` is written, so no cleanup code runs. That leaves an unapplied override record plus a leftover `002-resolution.json`.
  - A different retried override then succeeds, sets the file aside as `orphaned-1` with its bytes intact, and the killed override stays unapplied.
  - It then writes leftover evidence directly at ordinal 003 with `orphaned-1` already taken. After a committed configuration change, resume appends, its note names `orphaned-2`, and the existing `orphaned-1` is untouched.
  - Afterwards resume reports unchanged, and `report`, `dispatch-profile`, a later override and `delivery-context` all succeed.

**R2-2.** `plugin/docs/WORKFLOW.md:131` now says `/task/delivery_mode` accepts only `local-commit`, and that pull-request delivery is the default and never recorded as an override.

**R2-3.** `plugin/skills/task/SKILL.md:32-39`, `plugin/skills/bug/SKILL.md:32-39` and `plugin/skills/follow-up/SKILL.md:26-31` now say:
- Overrides are recorded only for configured tasks.
- Model and effort changes are among the recordable kinds.
- On exit 3 `not-configured`, follow the instruction by hand (local commit only means stop before any push or PR) and tell the user the runtime did not record it.

I confirmed the runtime really emits that code for override (`plugin-runtime.mjs:605`).

**R2-4.** `plugin/skills/ci/SKILL.md:43-44` and `plugin/docs/WORKFLOW.md:216-218` now also count a push trigger whose literal branch list names the task branch.

**R2-5.** In `tools/workflow/ci-inventory.mjs`:
- A job decision for an unknown key is refused only for files the scanner can parse (`:614`).
- For a file it cannot parse, decided keys missing from the fallback list are added as jobs (`:642-648`). "Jobs cannot be listed" is reported only when there are neither listed nor decided keys.
- A reason is still required by the existing shape check.
- Test CI-23 is at `tests/ci-inventory.test.mjs:685`.

**R2-6.**
- `plugin-runtime.mjs:264-266`: verify's JSON precondition is now `machine-local-invalid` for a machine-local failure.
- `tools/workflow/project-context.mjs:177`: `validateInWorktree` keeps the `machineLocal` flag.
- Tests:
  - A verification step at `tests/verification.test.mjs:781` runs `verify context` with a relative `KORDRUN_AUDIT_HOME`. It gets exit 3 `machine-local-invalid` with the machine-local headline and no value printed.
  - `tests/config-runtime.test.mjs:1791-1818` calls `validateInWorktree` in a child process and checks that the flag and headline survive, no value leaks, and the temporary worktree is removed.

**R2-10 (OV-21)** at `tests/override-runtime.test.mjs:473-516`.
- The order is now protocol-valid:
  1. The override is interrupted.
  2. Resume reports unchanged and delivery stays pull-request.
  3. The retried override (O002) applies.
  4. A `local-complete` delivery is recorded and asserted as the last record.
- The "recorder does not enforce an interrupted override" check moved to a second task. There, a `published` delivery returns status 0, appears in the record types, and has state `published`. No override follows it.

## Deviations
- **Fallback job-key list (`ci-inventory.mjs:479-485`)** is the only change beyond the fixes as briefed. It now reads quoted keys and `key :`, which are the misses the reviewer cited. Without it, a file whose first job key is quoted had `runs-on` listed as a job, and no decision could remove that. Truly unlistable keys, such as a flow mapping, are covered by the decision allowance and tested in CI-23.
- **Naming choices I made:** the `.orphaned-<k>.json` names, the new `set_aside_evidence` override output field, and the `machine-local-invalid` code (the brief's example).

## Scoped commands and counts
- `node --test tests/override-runtime.test.mjs`: 22 of 22 pass.
- `node --test tests/ci-inventory.test.mjs`: 23 of 23 pass.
- `node --test tests/config-runtime.test.mjs`: 101 of 101 pass.
- `node --test tests/verification.test.mjs`: 41 of 41 pass. The R2-6 step ran and passed.
- Adjacent check, `node --test tests/ci-readiness.test.mjs tests/plugin.test.mjs`: 104 of 104 pass.
- These runs were started after all edits in this session, and their output files are complete.

## Not done
- I did not revert the fix to watch OV-22 fail against the old code. It reproduces the reviewer's state, which the old code refused with "Unreferenced configuration evidence already exists".
- No full-suite run, as the brief asked for scoped tests only.
