# D021 test writer (W-tests, resume): finish repair round 1

## Changed behavior
A has joined (agents/019-impl-repair1-result.md):
- m2 refusal text: "a skill name matches …". Routing reports the exclusion reason `name-invalid`.
- m3 text (exact): code `agent.not-declared`, message "project agent android-ui (the agent of D001) is no
  longer a specialist declared for implementer in the latest configuration resolution; rerun
  dispatch-profile with --agent kordrun:implementer …". The follow-up reason is "agent changed since D001:
  android-ui→kordrun:implementer; a resume cannot change the agent".
- dispatch-profile also blocks a resume of an undeclared anchored specialist.

## Relevant files
Your files from agents/020-tests-repair1-result.md, plus scripts/test-shards.mjs.

## Existing coverage
Your round-1 edits (m6 fragments, m2/m3 tests, M1 header, m7, m5, workflow.test.mjs).

## Scoped test command
`node --test tests/routing-skills.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/routing-replay.test.mjs tests/config-v2.test.mjs tools/workflow/workflow.test.mjs tests/test-writer-routing.test.mjs`

## Tasks
1. Pin the m2/m3 fragments to the actual text.
2. Run the scoped command once and fix test-side mismatches.
3. m10: measure routing-skills, routing-agents, routing-record and test-writer-routing alone, set their
   weights, and drop 'estimated' for each.

Report the actual totals, the per-file solo timings and any implementation defects found. Never weaken an
assertion. Report before the turn limit.
