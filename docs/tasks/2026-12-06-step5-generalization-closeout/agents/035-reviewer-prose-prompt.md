D035 — W-reviewer, targeted re-review of the step 8 prose (snapshot S5). Read-only.

Snapshot S5: content fingerprint `bb2fde9d1584e98c704735a8269bdc48c01136c17af080a65cde3e95177b7a22`
(evidence/016-content.json). Compared with S4 (evidence/011-content.json) only these files changed, and no code or
test file changed:

- AGENTS.md, CLAUDE.md, README.md: hosted CI results are reported in the pull request, not the roadmap; "full YAML parsing".
- docs/CONFIG_LOADER.md (around line 114): SF-2, machine-local warnings stored in each recorded resolution, never trigger an append.
- docs/USER_WORKFLOWS.md:172: R3-8 "full YAML parsing".
- docs/WORKFLOW_CONFIG_CONTRACT.md: §4 override paragraph (R3-6 set-aside and lock); §15 "Overrides with quotes"
  output list, new "Task write lock" bullet with the accepted known limits R3-1 to R3-4, new "Machine-local warnings in
  recorded evidence" bullet (SF-2); §15 CI inventory decision rule (R3-7).
- docs/WORKFLOW_PLATFORM_ROADMAP.md: step 5 closeout, with placeholders filled from the evidence files, known limits and the checklist rows.
- docs/workflow-config/VALIDATION_CASES.md: coverage table placeholders filled; OV-22 to OV-24, HR-01 to HR-04 and DE-05 added; MI-1 note.
- plugin/docs/WORKFLOW.md (override output list) and plugin/skills/{task,bug,follow-up}/SKILL.md (R3-5 exit 3 task-locked).

Dispositions are in decisions.md D-08 and D-09 (no further code repair; R3-1 to R3-4 recorded as known limits).

Check:
1. Each changed statement against the code (task-record.mjs lock and writeNewEvidence, plugin-runtime.mjs override and
   resume output, project-context.mjs changedSources and warnings, ci-inventory.mjs decision rule).
2. Every roadmap and validation-case claim against the evidence it links: evidence/004, 007, 012 (live CLI on S4),
   013 (C4 on S4). Evidence 014 (C4 on the final candidate) and 015 (final full checks) are being produced now and
   may not exist yet. Report any claim that would be false if those runs pass as on S4.
3. That nothing claims hosted CI results, merges or future observations, and that no machine-local path, user name or
   credential appears in the changed text.

Report merge blockers, should-fix and minor items with file:line evidence. Keep it short; no shell is needed.
