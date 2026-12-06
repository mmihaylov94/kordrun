# D001 — planner (new) — draft plan

Task: docs/tasks/2026-12-05-config-aware-verification (feature workflow, branch
feat/2026-12-05-config-aware-verification, base origin/main cba0710). Original request:
docs/tasks/2026-12-05-config-aware-verification/prompts/001.md. Read all of it; it is authoritative
for scope, exclusions, verification and delivery.

Role: kordrun:planner, read-only. Draft the plan; do not implement. Return the plan text in full as
your final report: the coordinator saves it as plan.md. End with a short, separate list of material
questions for the user (only those the contract and request do not already settle), each with
options and your recommendation, and any contract change you believe is substantive.

## Read

- AGENTS.md, CLAUDE.md, README.md, docs/USER_WORKFLOWS.md, docs/CONFIG_LOADER.md
- docs/WORKFLOW_CONFIG_CONTRACT.md §3, §4, §6–§10, §13, §15
- docs/workflow-config/VALIDATION_CASES.md: the command/argument, verification, CI and acceptance
  cases (C-*, V-*, AT-*, etc.) and section 18 mapping; skim the rest only as needed
- docs/WORKFLOW_PLATFORM_ROADMAP.md step 5; docs/CI.md
- plugin/docs/{WORKFLOW,AUDIT,OUTCOMES}.md, plugin/skills/{test,commit,ci,task,bug}/SKILL.md
- Code: tools/workflow/{config-loader (loadConfig, resolveCommandArgv, Windows argument rules),
  project-context, plugin-runtime, fingerprint, task-record}.mjs, scripts/plugin-package.mjs,
  package.json, .github/workflows/workflow-tools.yml, tests/{config-runtime,plugin,package,
  config-loader,outcome-record}.test.mjs and tests/{runtime-fixtures,config-fixtures}.mjs

## Coordinator observations to resolve in the plan (not decisions)

1. Verification consumer. The test skill today is generic prose. Design a small, testable helper
   reachable through the packaged runtime (e.g. new subcommands) that, for a configured repo, loads
   the committed configuration (reusing project-context/loader, the committed-and-unchanged checks
   and the "configuration changed since the last resolution; run runtime resume" protection for a
   task), lists rules with their applies_when text, docs, manual acceptance and commands, and
   validates a coordinator/runner-supplied applicability decision set (every rule decided with a
   reason; empty commands = review-only; unknown IDs rejected; extra_verification only additive).
   Decide where those decisions and results live (immutable evidence file vs. new record type) and
   keep it compatible with historical audits. Unconfigured repos keep today's behaviour.
2. Rendering. Implement contract §7 PowerShell and POSIX/Git Bash rendering from the validated
   loader config via resolveCommandArgv (never from redacted resolution evidence). cwd: absolute
   native path; Git Bash forward slashes; failed cd prevents execution; exit status preserved. Check
   whether resolveCommandArgv already returns cwd and enforces the Windows/batch/extra_args rules
   or whether the renderer must add anything. The helper prints a command line for the agent to
   run through its own shell tool; it never spawns configured commands.
3. exclusive_group / single runner: decide the minimal supported mechanism (e.g. the helper groups
   selected commands and states they run sequentially by the sole runner; no scheduler, no lock
   daemon). Say how a test proves it.
4. Stale evidence: verification evidence must carry the configuration reference (latest
   config-resolution ordinal/hash and source hashes) and the content manifest; reuse must detect a
   config change and content delta and report it explicitly.
5. Delivery: commit/ci skills hardcode origin and bug/. Replace with values from the recorded/
   resolved configuration (remote, default/protected branches, prefixes, repository slug), keeping
   bootstrap behaviour for unconfigured tasks. Consider a runtime subcommand printing the delivery
   context for a task so skills do not re-derive it.
6. CI readiness evaluator: pure function over observed inputs (PR view JSON incl. headRefOid and
   statusCheckRollup, gh run list, rulesets for the base branch, legacy branch protection with
   explicit 404/403 handling, declared ci.required_checks, workflow files/applicability notes,
   manual acceptance evidence, carried-forward gates, local intended head) → decision (ready /
   pending / blocked / unverified / no-ci-configured) with per-check reasons and warnings (drift).
   Decide input format (raw gh JSON saved as evidence vs. normalized), CLI exposure, and how the
   skill gathers inputs through the normal shell tool (no network in tests). Define skipped/neutral
   handling (explanation required; never satisfies a required gate), head recheck before ready.
7. Tests: offline fixtures; real-shell probes for powershell.exe / pwsh / bash when available,
   labelled not run otherwise; harmless fixture scripts (never example configs, never Gradle);
   installed-artifact tests outside the source checkout (scripts/plugin-package.mjs allowlist).
   Map validation cases to tests; list deferrals.
8. Docs to update: plugin skills/docs, CONFIG_LOADER.md, USER_WORKFLOWS.md, contract progress notes,
   roadmap step 5, AGENTS.md/CLAUDE.md unmigrated lists (consistently), project-context UNMIGRATED.
9. Ownership: propose at most two implementer slices with disjoint files (e.g. verification +
   rendering vs. CI readiness + delivery context) and a test-writer ownership split, with settled
   interfaces (function signatures, CLI shapes, JSON schemas) so writers can overlap.
10. Out of scope per the request: user-instruction override persistence, applying profiles, legacy
    start-task/validator profiles, machine-local format, collector/service, permission profiles,
    CI-rule changes, Dayflow activation. This repository has no kordrun.config.json and must not
    gain an active one.

Keep the plan bounded and concrete: acceptance criteria numbered (AC1…), code map, interfaces,
ownership, verification route (scoped checks, then one stable full `npm run check`), risks.
