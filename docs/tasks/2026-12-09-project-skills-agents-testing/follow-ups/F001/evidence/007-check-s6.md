# F001 check run S6 after repair round 2 (coordinator, single check runner)

- Snapshot: content fingerprint 673ff38d76be679e32a51e257b90ef4ac56b7f5ee01aeb4c976ff29a48b26667
  ([006-content-manifest.json](006-content-manifest.json)).
  - Delta from S5 (d2571454): plugin/docs/WORKFLOW.md, tests/routing-agents.test.mjs,
    tests/routing-skills.test.mjs and tools/workflow/frontmatter.mjs. No additions or removals.
- Environment: Windows 11, Node v26.13.1, Git Bash. Started 2026-12-10T05:24:16Z, ended 05:36:19Z. After
  the run, `fingerprint --compare` reported `unchanged: true`.
- Commands: the S5 set ([005-check-s5.md](005-check-s5.md)), then the reproduction script.

## Results (verbatim)

```
Workflow definitions and required files are valid.
Windows shard assignment covers package.json's 64 test files exactly once.
ℹ tests 323
ℹ pass 310
ℹ fail 0
ℹ cancelled 0
ℹ skipped 13
suites-exit=0
✔ F001 F1 (fixture) a replacement result carrying the previous runtime ID is rejected and the records, status and ledger are byte-identical (12605.5572ms)
✔ F001 F1 (fixture) a corrected replacement result with its own runtime ID is recorded, the worker ID stays, and resumes follow the new ID only (18504.1374ms)
✔ F001 F1 (fixture) every runtime ID retired by earlier replacements stays refused for later replacement results and dispatches (43382.0576ms)
✔ F001 F1 (fixture) a stored record set where a replacement result reused the old runtime ID is still read, rendered and reported (13864.4743ms)
✔ F001 R1 m1 (fixture) a resume naming a runtime ID retired by a replacement whose result had no ID is rejected untouched; a fresh ID is accepted (17808.3286ms)
✔ F001 F2 a specialist whose description is missing or blank is excluded as description-missing; the valid one is still selected (20676.5711ms)
✔ F001 F2 dispatch-profile --agent blocks a description-less specialist with agent.definition-description-missing and the recorder refuses it; a valid one dispatches and records (38872.1585ms)
✔ F001 F1 the recorder refuses quoted-key, spaced-key and undetermined manual-only skills (audit untouched) and accepts an ordinary skill and explicit false (14078.702ms)
✔ F001 F1 parseFrontmatter reads quoted keys and keys with spaces or tabs before the colon (0.5533ms)
✔ F001 F1 modelInvocation: one column-0 key line with a plain boolean decides; no mention is absent; everything else is undetermined (2.1328ms)
✔ F001 F1 quoted-key and spaced-key manual-only skills are excluded, further undetermined forms are manual-only-unparsed, ordinary and explicit false stay eligible (18513.5079ms)
✔ F001 M1 descriptionOf: empty, ~, null/Null/NULL, a comment, and flow, tag, anchor or alias forms are missing; quoted values are unquoted and trimmed (1.3308ms)
✔ F001 M1 a skill whose description YAML reads as null, or is a flow or tag form, is excluded as description-missing; a quoted "null" stays eligible (16469.7581ms)
R1 eligible: ["copywriting","translate"] excluded: [{"name":"broken","path":".claude/skills/broken/SKILL.md","reason":"frontmatter-unparsed"},{"name":"quoted-key","path":".claude/skills/quoted-key/SKILL.md","reason":"manual-only"},{"name":"release-notes","path":".claude/skills/release-notes/SKILL.md
R2 record exit 1 skill quoted-key is manual-only (disable-model-invocation: true).
R3 selected: {"source":"builtin","name":"kordrun:implementer"} excluded: [{"agent":"android-ui","reason":"no-tag-overlap"},{"agent":"ui-reviewer","reason":"role-not-declared"},{"agent":"no-maxturns","reason":"no-tag-overlap"},{"agent":"too-many-turns","reason":"no-tag-overlap"},{"agent":"no-descript
R3 dispatch-profile exit 1 decision blocked [{"code":"agent.definition-description-missing","severity":"error","field":"agent","message":"project agent no-description definition .claude/agents/no-description.md is description-missing: its frontmatter description is missing or blank; commit a definit
ℹ tests 3
ℹ pass 3
ℹ fail 0
repro-exit=0
```

tests/config-runtime.test.mjs was not run locally. Hosted CI runs the full suite on the published head.
