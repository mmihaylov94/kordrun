# Decision 004: wave 1 join (A1, B, W-tests phase 1)

Joined: A1 (agents/006-impl-a1-result.md), B (agents/010-impl-b-result.md,
agents/011-impl-b-default-result.md), W-tests phase 1 (agents/009-tests-result.md).

Open questions, decided by the coordinator:

1. **AC4 candidate diagnostics (A1 vs W-tests).** Candidate diagnostics keep warnings such as
   `max_turns.installed-lower`, the same as dispatch-profile today. W-tests changes the AC4 test so it
   asserts `decision: dispatch` and no error-level diagnostics (or uses a fixture whose maxTurns equals
   the cap). The runtime does not change.
2. **dispatch-profile `agent` key.** It is present only for project agents (A1's choice), to keep
   built-in output byte-identical. Docs and tests follow that.
3. **Changing the agent of an anchored worker (W-tests ambiguity 2, AC16).** `--agent <name>` that
   differs from the anchor no longer exits 2. dispatch-profile returns `replacement-required` with a
   generated reason naming the old and new agent. The `fresh_agent_parameters` and
   `fresh_profile_evidence` are evaluated against the new agent. `--agent kordrun:<role>` names the
   built-in explicitly, so a specialist worker can be replaced by the built-in in the same way.
   `usage.agent` stays for an undeclared agent. `usage.agent-anchor` is retired. The recorder accepts
   the generated reason verbatim, as for other profile-driven replacements. Owner: A2. B's docs
   mention of `usage.agent-anchor` is corrected in the docs-correction step after review.
4. **Ownership moves for A2:**
   - `tests/plugin.test.mjs` (the runtime file list needs `frontmatter.mjs` and `routing.mjs`) moves from B,
     which has finished, to A2.
   - A2 owns the A-side test failures B listed: historical-resume HR-02..04, per decision 003 item 5
     (assert the new appended-then-unchanged behaviour; fixture untouched), and profile-report :263 and :364.
5. **Ownership for W-tests:** `package.json` `scripts.test` gains the six new test files. A1 needed no
   package.json change, so this file is free.
6. **Concurrency.** A2 (resume of W-impl-runtime) and the W-tests resume run in parallel: 2 active
   agents, 1 implementer. W-tests now runs the A1- and B-dependent tests (routing-skills,
   routing-agents, config-specialists). It runs the A2-dependent tests only after A2 joins.
