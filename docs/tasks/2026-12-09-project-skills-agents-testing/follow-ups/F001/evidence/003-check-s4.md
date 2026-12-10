# F001 check run S4 (coordinator, single check runner)

- Snapshot: working tree on feat/2026-12-09-project-skills-agents-testing at c437e9e plus the uncommitted F001
  changes. Content fingerprint 05f1a09bf50a977d69899c6a00b7a180ce2bbcd9ae90d1e3f16b96b098c97bba
  ([002-content-manifest.json](002-content-manifest.json)).
  - Delta from the parent's final content (evidence/006, 901824c6): 11 changed files and no additions or
    removals.
  - Changed files: docs/USER_WORKFLOWS.md, docs/workflow-config/VALIDATION_CASES.md, plugin/docs/AUDIT.md,
    plugin/docs/WORKFLOW.md, tests/routing-agents.test.mjs, tests/routing-record.test.mjs,
    tests/routing-skills.test.mjs, tools/workflow/dispatch-profile.mjs, tools/workflow/frontmatter.mjs,
    tools/workflow/routing.mjs and tools/workflow/task-record.mjs.
- Environment: Windows 11, Node v26.13.1, Git Bash. Started 2026-12-10T04:24:27Z, ended 04:34:15Z. After
  the run, `fingerprint --compare` against the manifest reported `unchanged: true`.
- Commands, in order:
  1. `npm run validate`
  2. `npm run test:shards`
  3. `node --test` on the routing, recorder and test-writer suites: tests/routing-skills.test.mjs,
     routing-agents.test.mjs, routing-record.test.mjs, config-specialists.test.mjs,
     test-writer-routing.test.mjs and routing-replay.test.mjs. Also on the suites that read the changed
     docs or the parser: tests/plugin.test.mjs, plugin-install.test.mjs, bookkeeping-replay.test.mjs,
     dayflow-equality.test.mjs, legacy-cli.test.mjs and tools/workflow/workflow.test.mjs.
  4. `node --test follow-ups/F001/evidence/001-reproduction.mjs`

## Results (verbatim)

```
Workflow definitions and required files are valid.
Windows shard assignment covers package.json's 64 test files exactly once.
ℹ tests 246
ℹ pass 233
ℹ fail 0
ℹ cancelled 0
ℹ skipped 13
suites-exit=0
✔ F001 F2 a specialist whose description is missing or blank is excluded as description-missing; the valid one is still selected (10544.303ms)
✔ F001 F2 dispatch-profile --agent blocks a description-less specialist with agent.definition-description-missing and the recorder refuses it; a valid one dispatches and records (18631.0642ms)
✔ F001 F1 the recorder refuses quoted-key, spaced-key and undetermined manual-only skills (audit untouched) and accepts an ordinary skill and explicit false (9729.0824ms)
✔ F001 F1 parseFrontmatter reads quoted keys and keys with spaces or tabs before the colon (0.5733ms)
✔ F001 F1 modelInvocation: one column-0 key line with a plain boolean decides; no mention is absent; everything else is undetermined (2.0815ms)
✔ F001 F1 quoted-key and spaced-key manual-only skills are excluded, further undetermined forms are manual-only-unparsed, ordinary and explicit false stay eligible (18886.6305ms)
```

Reproduction after the fix (it failed 3 of 3 before; see [001-reproduction.md](001-reproduction.md)):

```
R1 eligible: ["copywriting","translate"] excluded: [{"name":"broken","path":".claude/skills/broken/SKILL.md","reason":"frontmatter-unparsed"},{"name":"quoted-key","path":".claude/skills/quoted-key/SKILL.md","reason":"manual-only"},{"name":"release-notes","path":".claude/skills/release-notes/SKILL.md","reason":"manual-only"},{"name":"spaced-key","path":".claude/skills/spaced-key/SKILL.md","reason":
R2 record exit 1 skill quoted-key is manual-only (disable-model-invocation: true).
R3 selected: {"source":"builtin","name":"kordrun:implementer"} excluded: [{"agent":"android-ui","reason":"no-tag-overlap"},{"agent":"ui-reviewer","reason":"role-not-declared"},{"agent":"no-maxturns","reason":"no-tag-overlap"},{"agent":"too-many-turns","reason":"no-tag-overlap"},{"agent":"no-description","reason":"description-missing"}]
R3 dispatch-profile exit 1 decision blocked [{"code":"agent.definition-description-missing","severity":"error","field":"agent","message":"project agent no-description definition .claude/agents/no-description.md is description-missing: its frontmatter description is missing or blank; commit a definition with a non-empty description, or dispatch the built-in agent and record the reason."},{"code":"m
ℹ tests 3
ℹ pass 3
ℹ fail 0
repro-exit=0
```

Skips (13) are the existing platform and opt-in skips in these files. The full suite was not run locally;
hosted CI runs it on the published head. This is local verification only.
