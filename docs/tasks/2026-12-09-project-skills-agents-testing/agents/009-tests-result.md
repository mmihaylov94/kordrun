The refusal message I guessed matches the existing text in `task-record.mjs`.

## W-tests phase 1 report

**I ran no tests.** No implementation slice has joined. Every file passes `node --check` only; none is verified against an implementation.

### Files written
All paths are under `c:\Users\mmiha\Programming\kordrun\`:
- `tests/routing-fixtures.mjs` (shared helpers)
- `tests/fixtures/capture-routing-replay.mjs`
- `tests/fixtures/routing-replay/work-items.json`
- `tests/fixtures/routing-replay/source.json`
- `tests/routing-skills.test.mjs`
- `tests/config-specialists.test.mjs`
- `tests/routing-agents.test.mjs`
- `tests/routing-record.test.mjs`
- `tests/test-writer-routing.test.mjs`
- `tests/routing-replay.test.mjs`
- `scripts/test-shards.mjs` (the six new test files added, timings marked `'estimated'`)

I edited no implementation files and no audit indexes, and committed no `.claude/` directory. Skill and agent fixtures are created in temporary git repositories.

### Acceptance criteria covered
- **AC1, AC2, AC18:** `routing-skills.test.mjs`
- **AC3:** `config-specialists.test.mjs`
- **AC4, AC5, AC7:** `routing-agents.test.mjs`
- **AC6, AC8, AC9, AC14, AC15, AC16, AC17:** `routing-record.test.mjs`
- **AC10:** `test-writer-routing.test.mjs`
- **AC11:** `routing-replay.test.mjs`

### Replay fixture: actual counts
Captured from the PR #16 records: 130 records and **53 dispatches**, not 36. 36 is the task scope alone; follow-up F001 adds 11 dispatches and F002 adds 6.

| Role | Dispatches |
|---|---|
| planner | 3 |
| plan-critic | 2 |
| implementer | 19 |
| test-writer | 17 |
| code-reviewer | 11 |
| docs-updater | 1 |
| bug-investigator | 0 |

- **Check-running dispatches:** 7 (D014, D022, D026, D030, D033, D036, D043).
- **Repeat on an unchanged snapshot:** 1 (D036 repeats D033).
- **D035:** cancelled; it is classified by an explicit table.
- **Identities:** two implementers (W-impl-a and W-impl-b) and one per other role.

### What the replay test does
`routing-replay.test.mjs` replays all 53 items twice:
- **Before:** as recorded, with the check commands run manually.
- **After:** on the lightweight route, where the recorder refuses what the route forbids and checks go through `verify run`.

It prints a counts-only table labelled "structural what-if, not a benchmark". I wrote it against fixtures I read but could not run, so expect adjustment on the first run. The riskiest points:
- whether `verify run` fingerprints my `src/app.kt` snapshot change;
- the shape of the follow-up route record (`scope` / `evidence_path`);
- the file-based follow-up start and finish events.

It skips when no usable shell is available, except on CI.

### Which tests wait on which slice
- **A1:** routing-skills, routing-agents, and the parser and installed-profile tests.
- **B:** config-specialists.
- **A2:** routing-record, the recorder cases in test-writer-routing, and routing-replay.

### Needs another owner
`package.json` `scripts.test` must list the six new files. That file is outside my ownership, so I did not edit it.

### Ambiguities in the shapes
1. The dispatch-profile `agent` key: I assert it is absent for built-in agents, reading "byte-identical" literally. It could instead be `agent: null`.
2. AC16, a replacement that changes the agent: `--agent` on an anchored worker must equal the anchor's agent, so I found no way to produce matching evidence for a different agent. I left that case untested. I do test a skill change on replacement and the verbatim generated reason.
3. The refusal message for an ineligible skill: I assert the skill name plus "manual-only", not the full wording.
4. Vocabulary scope: A1 makes it role-scoped. My tests assert inclusion only.
5. The hook for a multi-role or undeclared specialist that has an existing definition file: AC17 says "keeps null", and I assert null strictly. However, `normalizeHook` reads `configured_*` from the definition file.
6. Block-scalar trailing whitespace: my parser tests assert exact joins.
7. Precedence of excluded reasons: I test only unambiguous combinations. A1's order is role-not-declared, then no-tag-overlap, then definition status.
8. The report note wording is not asserted.
9. Replay mode comparison: a recorded new or resume mode may differ from the runtime decision, for example a resume after the cancelled D035. I record differences in the output instead of asserting equality.
10. Replay route refusals: I assume the recorder refuses with "route lightweight: record an escalation to full before dispatching kordrun:<role>", the current `task-record.mjs` text.

When the slices join, tell me and I will run the scoped command:
`node --test tests/routing-skills.test.mjs tests/config-specialists.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs tests/routing-replay.test.mjs`
I will not run `npm run check`.
