# F001 reproduction on c437e9e (before any fix)

Script: [001-reproduction.mjs](001-reproduction.mjs). It uses the committed routing harness
(tests/routing-fixtures.mjs) to build a temporary configured repository. Each assertion states the correct
behaviour, so every failure below reproduces a reported defect. Command:
`node --test docs/tasks/2026-12-09-project-skills-agents-testing/follow-ups/F001/evidence/001-reproduction.mjs`
(run from a scratch copy whose import pointed at tests/routing-fixtures.mjs). Windows 11, Node v26.13.1,
2026-12-10. The R3 dispatch-profile assertion compared against `new` in this run; the saved script compares
against `dispatch`, the actual decision value. The selection assertion failed first either way.

Output (relevant lines, verbatim):

```
R1 eligible: ["copywriting","quoted-key","spaced-key","translate"] excluded: [{"name":"broken","path":".claude/skills/broken/SKILL.md","reason":"frontmatter-unparsed"},{"name":"release-notes","path":".claude/skills/release-notes/SKILL.md","reason":"manual-only"}]
R2 record exit 0 Recorded audit views: work/audit/2026-12-10-routing
R3 selected: {"source":"project","name":"no-description"} excluded: [{"agent":"android-ui","reason":"no-tag-overlap"},{"agent":"ui-reviewer","reason":"role-not-declared"},{"agent":"no-maxturns","reason":"no-tag-overlap"},{"agent":"too-many-turns","reason":"no-tag-overlap"}]
R3 dispatch-profile exit 0 decision dispatch [{"code":"max_turns.installed-lower","severity":"warning","field":"max_turns","message":"kordrun:implementer installed definition maxTurns 60 is lower than the configured max_turns 80; the cap in effect per run is 60."}]
✖ R1 routing excludes the quoted-key and spaced-key manual-only skills (6943.1461ms)
✖ R2 the recorder refuses a dispatch that selects the quoted-key skill (7205.6102ms)
✖ R3 a specialist without a description is neither selected nor approved (7644.6607ms)
ℹ tests 3
ℹ pass 0
ℹ fail 3
  AssertionError [ERR_ASSERTION]: quoted-key is reported eligible
  AssertionError [ERR_ASSERTION]: the recorder accepted the quoted-key manual-only skill
  AssertionError [ERR_ASSERTION]: the description-less specialist was selected
exit=1
```

Findings:
- **F1 (skills).** `parseFrontmatter` reads a key only when it matches `^([A-Za-z][A-Za-z0-9_-]*):`, so
  `"disable-model-invocation": true` (quoted key) and `disable-model-invocation : true` (space before the
  colon) are not read. `inspectSkill` then treats the setting as absent (`'false'`), and the skill is
  eligible (R1). The recorder trusts the same `inspectSkill` status, so it accepts the dispatch (R2).
- **F2 (agents).** `inspectAgentDefinition` checks tracked, unmodified, frontmatter and `name`, but never
  `description`. Ranking, `dispatch-profile --agent` and the recorder all trust its `ok` status (R3).
