# D005 planner revision (W-planner, resume)

Inputs: user answers questions/001-qa.md (Q1 v2 config, Q2 role profile; Q3 settled by the request),
critic findings agents/004-critic-result.md, coordinator dispositions
decisions/002-critique-dispositions.md (all accepted, with the corrections stated there).

Produce plan revision 2 as a compact delta: rewrite only the sections that change (3.1, 3.3, 3.4, 3.5
if needed, acceptance criteria that change or are added, code map rows, ownership, replay design),
keeping section numbers so the result reads with agents/002-planner-result.md. Make the ownership
directly dispatchable:

- A1 (W-impl-runtime, first dispatch) and A2 (same worker, resumed after A1 joins): exact files,
  interfaces each exposes, and the existing tests each is expected to touch.
- B (W-impl-config-docs): exact files incl. docs, and the shared-defaults hash/fixture search.
- W-tests: new test files, fixture directory, scripts/test-shards.mjs, and when it may start against
  which settled interfaces.
- The per-slice scoped test commands.

Settle the shared frontmatter parser location and the exact field shapes (dispatch `agent`, `skills`,
result `reported_application`, routing output, anchor/workerState additions) so A, B and W-tests can
work in parallel without asking. Read code only where a decision needs it; keep within your turn
budget and write the revision as your final message.
