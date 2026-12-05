# D003 — plan-critic (new) — one critique pass

Task: docs/tasks/2026-12-05-config-aware-verification (feature, branch
feat/2026-12-05-config-aware-verification, base cba0710). Request: prompts/001.md (authoritative).
Plan: plan.md (revision 2 = agents/002-planner-resume-result.md plus the resolutions listed in
plan.md). User answers: clarifications.md; decisions.md. Coordinator probe:
evidence/001-powershell-exit-probe.md.

Role: kordrun:plan-critic, read-only, independent. Critique the finalized plan once against the
request, the contract (docs/WORKFLOW_CONFIG_CONTRACT.md §3, §4, §7, §9, §10, §15),
docs/workflow-config/VALIDATION_CASES.md §6, §12, §17, §18 and the actual code
(tools/workflow/{config-loader (resolveCommandArgv ~L1400), project-context, plugin-runtime,
task-record, fingerprint}.mjs, scripts/plugin-package.mjs, plugin/skills/{test,commit,ci}/SKILL.md).
Do not re-plan or repeat the investigation; verify the plan's claims that matter.

Focus on: requirement gaps vs the request (each bullet of sections 1–3 and Tests); interface
soundness (taskConfiguration, verify context/select/check, delivery-context, ci-readiness, JSON
shapes) and whether the two implementer slices and test writer can really overlap; correctness of the
CI readiness rules vs contract §9/Q-01..Q-11 (including rulesets vs legacy protection, unreadable
required set, skipped/neutral, no-CI vs missing, carried gates, head recheck); the amended PowerShell
form (safety, `$global:LASTEXITCODE` semantics, behaviour when a0 is not found, interaction with
`-ErrorAction Stop`, Claude's tool shell); stale-evidence and config-drift protections; absolute-path
leakage; installed-artifact coverage; historical audit compatibility; scope creep.

Return a prioritized list of findings (blocker / major / minor), each with evidence (file:line or
document section) and a concrete suggested correction. Keep it compact.
