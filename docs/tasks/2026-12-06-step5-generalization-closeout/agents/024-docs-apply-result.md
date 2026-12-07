Actual result of D024 (W-docs APPLY), as returned in the completion notification.
Usage reported: 58 tool uses, 203119 ms (this run).

---

I applied the draft to the ten listed files. I edited nothing under `plugin/`, `tools/` or `tests/`, and nothing under `docs/tasks/`. I resolved each item on my earlier "could not verify" list by reading the current code or the repair reports. I did not run any tests.

**Files changed**
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: the header line, a closeout progress block, known limits and a 16-row closeout checklist. The step 3 note, the "separate from" note and the current-references link are updated.
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: the status line, the section 4 override recording, the section 5 machine-local rules, the example (k) note and the section 13 progress note. Section 15 gets "superseded" marks on the old bullets and a new "Choices made when closing step 5" block.
- `docs/CONFIG_LOADER.md`: the status line, the machine-local input model, the consumers and the "Not delivered" list.
- `docs/workflow-config/VALIDATION_CASES.md`: cases MF-01 to MF-08 in section 7, the closed deferrals and a new closeout coverage table in section 18.
- `docs/USER_WORKFLOWS.md`: overrides, CI inventory and machine-local usage, the legacy-hooks text and both known limits.
- `docs/AGENT_AUDIT.md`: a new section on the names, stores, collector, retention and known limit.
- `docs/CI.md`: a new inventory note.
- `README.md`, `AGENTS.md` and `CLAUDE.md`: the "not migrated" statements removed, kept consistent with each other.

**Placeholders**
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: lines 67, 69, 75, 79, 81, 82, 84, 85, 88, 89, 90, 91, 92, 93 and 94.
- `docs/workflow-config/VALIDATION_CASES.md`: lines 407, 410, 413, 417 and 419.

Line 67 is the Dayflow branch commit. Line 69 is the local and hosted check results. The rest are the checklist and coverage cells.

**Draft statements dropped or changed**
- **Local test results and the Dayflow commit.**
  - I dropped the earlier snapshot numbers, the fingerprint and `87b0818`, because they predate repair round 1.
  - Both are now `[COORDINATOR FILLS]`.
  - I did not cite the earlier live CLI run.
- **CI inventory rules.**
  - A `push` trigger is now decided against the task's head branch from `task.json`. The draft had no such rule.
  - YAML-typed plain names are undeterminable.
  - There is a new `name` decision.
  - Blobs are read as raw bytes and decoded strictly.
  - The decision field is `reason`, not `note`.
  - The scanner's unsupported list is taken from its code.
- **Machine-local.**
  - The `KORDRUN_*`/`DAYFLOW_*` equality is now described as lexical: normalized, case-insensitive on Windows, no real path.
  - Both default collector directories now give a labels-only warning for runtime commands, while the collector itself refuses.
  - Machine-local errors have their own headline.
  - Collector refusals name sources, not values. Only a directory the caller passed as `--data-dir` is echoed.
- **Overrides.**
  - An interrupted override is not applied and its evidence is removed. A retry records the next O number.
  - I added the exit-code list, taken from the plugin runtime.
- **Two known limits added.**
  - A broken machine file at the default location stops hook capture even with `KORDRUN_AUDIT_HOME` set.
  - `report` refuses a store folder without `layout.json`; I cited this as behavior at `1a044c8`, from `decisions.md` D-06.
- **Test ranges.** The checklist now cites LC-01 to LC-11, OV-21, CI-01 to CI-22 and ML-01 to ML-19, as listed in the repair reports.
- **Draft items dropped or resolved.**
  - I dropped the open question about the collector task names. They are `Kordrun\TokenCollector` and `KordrunTokenCollector`, with the Dayflow names as legacy.
  - I confirmed the service identity accepts both `kordrun-agent-audit` and `dayflow-agent-audit`.
  - I dropped the "unmatched run" wording from my first draft.
- **Checklist rows.** Row 14 (Windows and Linux, relocated artifact) is now `pending` instead of `delivered (fixture-tested) locally`. Row 15 gained a `[COORDINATOR FILLS]` cell for the Dayflow test results.

**Not confirmed**
- The Dayflow-side claims still come only from `agents/014-dayflow-implementer-result.md`: hooks removed, 15 docs, and the E-01 to E-10 values. I did not inspect the Dayflow repository.
- I confirmed the machine-file location and format and the override output from code. I did not run them.
- I did not confirm the `ML-02` to `ML-06` mapping for MF-01 to MF-08 by reading the test bodies; it rests on test titles.
