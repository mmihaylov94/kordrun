# D017 documentation drafter (W-docs, kordrun:docs-updater, DRAFT mode, new)

Task: docs/tasks/2026-12-09-project-skills-agents-testing. The request is in prompts/001.md. The
behavior is the frozen working tree (fingerprint f09a835a…, evidence/001-content-manifest.json).
Decisions: decisions/003-test-writer-default-blocker.md, 004-wave1-join.md, 005-a2-join.md.

DRAFT mode: stay read-only and return exact proposed patches (file, the old text, the new text).

Check these documents against the actual code: plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md,
plugin/agents/*.md, plugin/skills/{task,bug,follow-up,test}/SKILL.md, docs/USER_WORKFLOWS.md (the user
guide), docs/WORKFLOW_CONFIG_CONTRACT.md §17, docs/CONFIG_LOADER.md,
docs/workflow-config/VALIDATION_CASES.md §20, README.md, AGENTS.md and CLAUDE.md. The code to check them
against: tools/workflow/routing.mjs, dispatch-profile.mjs, task-record.mjs, audit-report.mjs,
plugin-runtime.mjs (routing command and help, captureHook), config-loader.mjs and validate.mjs.

Known corrections to draft (decision 005):
1. WORKFLOW.md:243-246 still describes `usage.agent-anchor`, which is retired. A differing `--agent`
   now gives `replacement-required` with a generated reason, and `--agent kordrun:<role>` selects the
   built-in agent (decision 004 item 3).
2. A replacement that omits `agent` or `skills` inherits the worker's current values. A new dispatch
   that omits them means built-in and no skills. Reflect this wherever the "absent" rule is described.

Also check:
- The exact command names, options, exit codes and diagnostic codes.
- Field shapes and view strings, against the code.
- That AGENTS.md and CLAUDE.md agree with each other.
- That the minimum-runtime statement and the older-runtime failure mode are present.
- That the user guide explains:
  - how to declare specialists;
  - how skills are selected;
  - root-only discovery;
  - that "path and purpose only" is not enforced;
  - the test-writer default (Sonnet/medium) and how to override it, with Dayflow's high as the example;
  - the one-time cost for in-flight configured tasks.
- That nothing claims live acceptance.

Keep the patches minimal. Do not restate unchanged text. Report before the turn limit.
