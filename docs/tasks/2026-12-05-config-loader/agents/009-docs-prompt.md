# D009 — docs updater (new) — DRAFT mode (read-only)

Task: docs/tasks/2026-12-05-config-loader (feature; branch feat/2026-12-05-config-loader).
Role: kordrun:docs-updater in **DRAFT** mode: do not edit any file. Return an exact proposed patch
(unified diff or exact old→new blocks per file) in your report.

## Inputs

- Request: prompts/001.md ("Update documentation to distinguish the implemented loader from the
  still-unmigrated consumers. Preserve historical audits and extraction provenance.")
- Plan: agents/001-planner-result.md §11 and agents/003-planner-resume-result.md (§3 D-a/F-19, D-u, §11,
  section A attention points), plan.md revision 3 settlements (A-1…A-4; the schema strings are already done
  by the implementer — do not touch the schema), decisions.md.
- Actual behaviour: tools/workflow/config-loader.mjs, config-json.mjs, config-schema.mjs,
  config-defaults.v1.json, agents/004-implementer-result.md and 007 (implementer decisions), tests/config-*.test.mjs.

## Files you may propose changes for

README.md, AGENTS.md, CLAUDE.md (keep AGENTS.md and CLAUDE.md consistent), new docs/CONFIG_LOADER.md,
docs/WORKFLOW_CONFIG_CONTRACT.md (status line/table, §13 step-5 progress note, a short "Implementation
decisions" list incl. A-1 example (i) normalisation, D-05 fix text, P-10 case-mismatch code; normative rules
unchanged), docs/workflow-config/VALIDATION_CASES.md (banner + appended coverage section mapping case groups
to committed tests or named deferrals incl. H-05 supersession; do not rewrite existing rows),
docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/USER_WORKFLOWS.md, docs/EXTRACTION.md (only if stale).
Not allowed: plugin/**, templates/**, provenance/**, examples, docs/tasks/** (historical audits), code, tests.

## Requirements

- Describe only delivered behaviour: the loader API exists; launcher/bootstrap/recorder/skills/CI readiness
  do not consume kordrun.config.json; the bootstrap still refuses an active file; no shell rendering, no
  config-resolution record writing, no machine-local file format, no DAYFLOW_* rename.
- docs/CONFIG_LOADER.md: API, inputs, outputs, diagnostic format/codes/order, redaction, evidence verification
  limits, machine-local input model, known limitations (F-19 stale plugin text: plugin-runtime.mjs:2,:72,
  plugin/docs/WORKFLOW.md:4-5; file-symlink test skipped without privileges; macOS not supported), deferred items.
- Concise, accurate, verifiable against the code. Report any behaviour that contradicts the plan or contract.
