# D013 — docs-updater (new, DRAFT mode, read-only) — proposed documentation patch

Task: docs/tasks/2026-12-05-config-aware-verification. Request: prompts/001.md (Tests and
documentation; Scope boundaries). Plan revision 1 §8 docs list + revision 3 R3.7 docs scope
(agents/002-planner-resume-result.md, agents/005-planner-revision-result.md); decisions.md (U-1, U-2,
K-2: the §7/C-05 amendment ships in this delivery, confirmed by hosted probes before ready).
Delivered behaviour: read the actual code (tools/workflow/{command-render,verification,delivery,
ci-readiness,plugin-runtime,project-context}.mjs, plugin/skills/{test,commit,ci}/SKILL.md) and the
writer reports agents/007, 009, 010, 011. Coverage evidence: tests/{command-render,shell-probe,
verification,delivery-context,ci-readiness}.test.mjs titles (case IDs).

DRAFT mode: do not edit files. Return an exact proposed patch (unified diff or exact old→new blocks)
for: docs/CONFIG_LOADER.md, docs/USER_WORKFLOWS.md, docs/WORKFLOW_CONFIG_CONTRACT.md (status line,
§7 PowerShell form and its exit-status rationale per R3.3/U-1, §13 progress note, §15 new
implementation decisions: legacy-protection source, ruleset allowlist, exit codes 0/1/2/3,
evidence file + verify check instead of a record type, additional_commands not override provenance,
pwsh-on-Linux native path, no YAML discovery), docs/workflow-config/VALIDATION_CASES.md (§6 golden
PowerShell string and C-05 per amended form; a new §18 subsection mapping cases to the new tests and
naming deferrals), docs/WORKFLOW_PLATFORM_ROADMAP.md step 5 (new progress paragraph; update the
"Not delivered" list), AGENTS.md and CLAUDE.md (consistent unmigrated lists), README.md if its
status/setup text is affected, plugin/docs/WORKFLOW.md (configuration summary guidance: commands,
verification and CI are now consumed by verify/delivery-context/ci-readiness; delivery section) and
plugin/docs/AUDIT.md ("Reusing verification": verification evidence file and verify check).

Rules: describe only delivered behaviour; remove items from unmigrated lists only when delivered
(still undelivered: user-instruction override persistence, applying profiles, legacy start-task CLI,
validator profiles, machine-local inputs/A-03, .dayflow store and DAYFLOW_* rename, Dayflow
activation, YAML-based workflow discovery, integration_id binding); never claim hosted CI results;
keep existing doc tests passing (tests/config-contract.test.mjs checks contract/schema text — read
the assertions that touch these files before proposing changes; tests/config-runtime and plugin
tests may assert wording). Keep prose compact and consistent with the repository's style.
