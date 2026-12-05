# Coordinator prose corrections after the final review

Source: agents/021-reviewer-final-result.md, minor findings 1–4. Applied by the coordinator as exact,
single-occurrence replacements after verifying them against tools/workflow/plugin-runtime.mjs
(taskContext at :257-263: record for an unadopted bootstrap task skips configuration; bindPortable
always calls prepare, which loads it; verifyConfigured :231-248 enforces task.json immutability).
Minor finding 5 (CLAUDE.md scope wording) is optional and left unchanged, consistent with AGENTS.md.
Minor finding 6 (prune-scope tests only reach the remove-succeeds path) is a recorded test limitation.

Files: plugin/docs/AUDIT.md (example phase resume; immutability for configured tasks),
plugin/docs/WORKFLOW.md, docs/CONFIG_LOADER.md, docs/USER_WORKFLOWS.md (committed-file rule: record only
for configured tasks), docs/workflow-config/VALIDATION_CASES.md ("as planned" -> accepted deviation D-05).

Exact diff of these prose corrections:

```diff
+      "type": "config-resolution", "phase": "resume", "project_id": "<id>", "task_id": "<id>",
+immutable: resume, bind and record stop if it changes. Tasks
+- `prepare`, `start`, `resume`, `bind`, `record`, `report` and `fingerprint` load the project file. An absent file means the bootstrap policy. An invalid file stops the command with the diagnostics and `warning:` lines, and there is no fallback. `prepare`, `start`, `resume` and `bind`, and `record` for a configured task, also require the file to be tracked and unmodified; the read-only `report` and `fingerprint` do not. `record` for a bootstrap task that has not adopted configuration does not load the file.
+- Each configured task keeps `launch_arguments` and `configuration` in `task.json` and immutable `config-resolution` records (evidence: `resolution` plus `warnings`; `applied_overrides` holds launch-argument entries only). Details: [audit protocol](../plugin/docs/AUDIT.md).
+- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record.
+  `bind`, and `record` for a configured task, also require the file to be committed and unmodified;
+- Each configured task keeps raw launch arguments and immutable `config-resolution` records. `resume`
+- **Start is stricter than RT-07(c)** (implementer deviation accepted in decision D-05 of the task audit): a target whose enforced settings or `project.id` differ from the checkout is refused before the switch, even if its file is valid.
+defaults. prepare, start, resume and bind, and record for a configured task, also require the file to be
+outside tasks.root. A configured task never resumes unconfigured. A historical task in a repository
+  For a configured task the hook records configured_* from the latest verified config-resolution record,
+Read AUDIT.md for record schemas. The coordinator is the sole audit writer. Use runtime record (with --adopt-legacy on the first record to preserve the handwritten launcher status of an unconfigured bootstrap task; configured tasks start with generated views) for
```
