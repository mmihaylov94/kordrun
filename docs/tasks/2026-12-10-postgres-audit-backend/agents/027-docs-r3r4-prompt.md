# Docs updater, re-review fixes (D027, W-docs, APPLY)

The re-review is in agents/025-reviewer-rereview-resume-result.md and the dispositions in decisions/006. Edit only docs/AUDIT_BACKEND.md and
docs/WORKFLOW_PLATFORM_ROADMAP.md:
- R3: AUDIT_BACKEND.md around line 48: triggers make every data table append-only; schema_migrations, which only the
  migrator writes, has none. Around line 203: replace the task_json sentence after reading service/lib/ingest.mjs lines
  50-130. Task identity comes from the batch `task` header; `task_json` is stored from the batch's task.json document
  when the task is created. State exactly what the code does.
- R4: AUDIT_BACKEND.md line 24: "only two" root modules "and their imports" (audit-central-config.mjs imports
  machine-local.mjs and config-json.mjs).
- Roadmap checklist row 13: replace "pending: independent documentation review" with the fact that the independent re-review
  of the docs found two wording errors, now fixed (decisions/006). Hosted CI remains pending.
Report the exact changes.
