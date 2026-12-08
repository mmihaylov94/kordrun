# D025: W-reviewer (resume of D024), write the report

You reached your turn limit before you wrote a report. Write it now from what you have already read. Spend at most 15
more tool calls, and only on gaps that would change a blocker or major verdict.

Scope is unchanged from agents/024-reviewer-s2-prompt.md, plus the docs addendum sent during D024:
- Review the uncommitted docs patch in the main checkout (summary in agents/023-docs-apply-result.md).
- Check that the copyable commands and exit codes match the code.
- Check that no live result is claimed.
- Check the decision 006 contract wording.
- Check that no step 8-13 item is described as delivered.

The `status` probe retry is in tools/workflow/collector.mjs `status`, at the `?? await probe(report.port, { timeoutMs: 3000 })`
line.

The S2 `npm run check` results are not in yet. Give your verdict on the code and the docs, and state the gate as
"pending S2 check results".

Return:
- Findings ranked by severity, with evidence and a failure scenario.
- The closure table for MA1-MA5, m1-m10 and decision 006.
- The docs findings.
- What you could not review.
