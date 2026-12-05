# D001 — planner (new) — draft plan

Task: docs/tasks/2026-12-05-config-loader (feature workflow, branch feat/2026-12-05-config-loader,
base origin/main 9fb106b). Original request: docs/tasks/2026-12-05-config-loader/prompts/001.md — read it
in full; it is authoritative for scope, exclusions, verification and delivery.

Role: kordrun:planner, read-only. Draft the plan; do not implement.

## Read

- AGENTS.md, CLAUDE.md, README.md
- docs/WORKFLOW_CONFIG_CONTRACT.md (source of truth), docs/workflow-config/project-config.v1.schema.json,
  docs/workflow-config/VALIDATION_CASES.md, both docs/workflow-config/examples/*.json
- Relevant parts of docs/WORKFLOW_PLATFORM_ROADMAP.md (step 5) and docs/USER_WORKFLOWS.md
- Code you need for conventions/reuse: package.json, tools/workflow/{task-record,fingerprint,start-task,
  agent-audit,audit-store,validate,plugin-runtime}.mjs, tests/{package,plugin}.test.mjs,
  scripts/{pack,plugin-package}.mjs, .github/workflows/workflow-tools.yml, plugin/agents/*.md frontmatter.

## Coordinator observations to resolve in the plan (not decisions)

1. Contract §5/§13 says step 5 renames DAYFLOW_* variables; the request says do not rename in this task.
   The request narrows scope; treat renaming as deferred unless you find a real conflict.
2. Shell rendering (contract §7 PowerShell/POSIX strings, C-05..C-07b, C-13, C-15) is excluded by the
   request. Argument restrictions (C-08..C-11, C-14) and resolved-form checks (C-01..C-03, C-17) are in scope.
3. Machine-local file format and discovery are deferred. Decide how an explicit, testable machine-local
   input is expressed (for example entries already keyed by the contract's logical /machine/ pointers with
   source labels) without inventing a file format or key names.
4. Task overrides: `launch-argument` evidence is task.json, which does not yet record raw launch arguments
   (launcher integration excluded). Decide what the API verifies about evidence (presence, path form,
   existence inside the consuming repo?) and state it.
5. Shared defaults must be versioned and ship a complete profile for all seven roles. Identify the
   authoritative source for those values (plugin/agents frontmatter, validate.mjs constants, or a new
   versioned defaults file) and how drift between them is prevented or tested.
6. Schema validation without dependencies probably means a hand-written subset validator driven by the
   committed schema file, which then must ship in the package. Justify the chosen approach; justify any
   dependency explicitly if you propose one.
7. Read-only Git usage (check-ref-format, check-ignore, remote HEAD) must not mutate the repository;
   define how platform and repository root are supplied explicitly and how Git is invoked/injected for tests.
8. Where the module lives (tools/workflow/*.mjs is in package files and the plugin artifact copies
   selected tools) and whether the plugin artifact should include it now.

## Deliver

A plan draft (markdown, returned in your report; the coordinator saves it) containing:

- Goal, explicit exclusions (from the request) and assumptions.
- Public API: function names, inputs (repository root, platform, project file override path if any,
  machine-local inputs, task override records, git/fs injection), outputs (ok/diagnostics/warnings,
  effective config, resolution metadata) and the invalid-input guarantee.
- Diagnostic model: format, source labels, pointers, ordering and short-circuit rules, redaction.
- Merge/defaults/overrides/cross-field design keyed to contract sections.
- Code map and file ownership split suitable for one implementer and one test writer working in parallel
  with disjoint files and a settled interface (state the interface the test writer may rely on).
- Acceptance criteria (numbered AC-x) and a table mapping every validation case ID group from
  VALIDATION_CASES.md to an AC or to a named deferral class (consumer, shell, service, GitHub, launcher,
  resume/audit, design-hygiene already executed).
- Verification plan: focused commands during development, one full `npm run check` on stable content,
  packaging/offline install check, CI integration (npm test script list), Windows/Linux considerations.
- Documentation changes required and which files are owned by docs work.
- A compact batch (at most 4) of material clarification questions only where the contract contradicts
  itself or a policy decision is genuinely missing; each with options and your recommendation. Routine
  choices: decide and state them.

Report evidence (file:line) for contract contradictions you find. No hidden reasoning, no invented metrics.
