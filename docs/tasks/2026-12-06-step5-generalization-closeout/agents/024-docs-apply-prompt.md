APPLY mode for W-docs. Apply your draft (agents/018-docs-draft-result.md) to the listed files, with these changes.
Edit only: docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/WORKFLOW_CONFIG_CONTRACT.md, docs/CONFIG_LOADER.md,
docs/workflow-config/VALIDATION_CASES.md, docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md, docs/CI.md, README.md,
AGENTS.md, CLAUDE.md. Do not edit plugin/**, tools/**, tests/** or docs/tasks/**.

Changes to the draft:
1. Verify against the current code before writing (it changed in repair round 1; reports in
   agents/021-implementer-a-repair1-result.md and 022-implementer-b-repair1-result.md):
   - inventory: `push` is decided against the task's head branch from task.json (listed literal branch: applicable;
     literal list without it: not applicable; globs, branches-ignore, unknown head or no filter: undeterminable);
     workflow/job names that YAML would type as non-strings are undeterminable; a new `name` decision
     `{file, fact: "name", name, reason}` for an undeterminable name; blobs are read as raw bytes and decoded strictly
     (invalid UTF-8 is unreadable). Confirm the scanner-subset list and the decision field names (`reason` vs `note`)
     in tools/workflow/ci-inventory.mjs and fix your wording.
   - machine-local: the KORDRUN_*/DAYFLOW_* equality is lexical (normalized, case-insensitive on Windows, no real
     path); both default collector directories present gives a labels-only warning for runtime commands while the
     collector itself refuses; machine-local errors have their own headline ("Machine-local configuration is invalid
     (...)"); collector refusals name sources, not values.
   - overrides: an interrupted override (no resolution record after it) is not applied and its evidence is removed;
     retry records the next O number.
   - Resolve every item in your "Statements I could not verify" list by reading the code; drop any statement you
     still cannot confirm.
2. Add the two known limits: a broken machine file at the default location stops hook capture even when
   KORDRUN_AUDIT_HOME is set (intended; never silent; review M10), and `report` refuses an existing user-store folder
   without `layout.json` (pre-existing, unchanged; decisions.md D-06).
3. Live results: leave every `[COORDINATOR FILLS]` placeholder exactly as the literal text `[COORDINATOR FILLS]`
   so the coordinator can find and replace them; do not invent results. The live CLI flow has passed once on a
   pre-repair candidate and will be re-run; do not cite it.
4. Keep historical text; mark superseded statements as your draft does. Keep AGENTS.md and CLAUDE.md consistent.

Report: files changed with a short summary each, every remaining placeholder location (file:line), and any draft
statement you dropped or changed after reading the code.
