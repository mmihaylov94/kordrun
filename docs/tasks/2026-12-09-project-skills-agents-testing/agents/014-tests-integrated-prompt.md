# D014 test writer resume (W-tests): integrated run after A2

## Changed behavior
A2 joined (agents/012-impl-a2-result.md). Coordinator dispositions are in decisions/005-a2-join.md:
- Items 1–4 are test-side fixes for you.
- Replacement inherits `agent`/`skills` when they are omitted.
- `--agent kordrun:<role>` selects the built-in agent for new and anchored workers.
- A blocked profile wins over a replacement.

## Relevant files
Yours, as in agents/008-tests-prompt.md, plus package.json `scripts.test`. All implementation files are
read-only for you.

## Existing coverage
Your files after run 1 (agents/013-tests-run1-result.md). The AC16 agent-change case in
routing-record.test.mjs is still un-updated.

## Scoped test command
`node --test tests/routing-skills.test.mjs tests/config-specialists.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs tests/routing-replay.test.mjs`

## Tasks
1. Apply decision 005 items 1–4.
2. Update AC16 to the decision 004/005 behaviour.
3. Run the scoped command and make the replay run against the real tree.
4. Report actual results: pass/fail counts, any failure you believe is an implementation defect (with
   evidence), and the replay's printed before/after table verbatim.

Never weaken an assertion just to make it pass. Do not run `npm run check`. Report before the turn limit.
