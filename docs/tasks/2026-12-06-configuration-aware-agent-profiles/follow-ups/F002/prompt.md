/kordrun:follow-up docs/tasks/2026-12-06-configuration-aware-agent-profiles

Continue [Kordrun PR #9](https://github.com/mmihaylov94/kordrun/pull/9) on its existing branch. Start the next numbered follow-up using the existing task audit. This message includes the command and complete request.

Fix automatic continuation attribution in `tools/workflow/audit-report.mjs`. The first follow-up fixed attribution for recorded resumes. Claude can also continue an agent automatically under the same runtime ID without a new dispatch record. The parent audit documents this in `evidence/002-live-turn-cap-addendum.md`, observation O6.

**Reproduce and fix**

Create a regression with one recorded initial dispatch, a partial result, two observed activations under the same runtime ID, and API request telemetry only from the automatic continuation. The current report attributes that request to the original dispatch and marks its model and effort as matching.

When lifecycle evidence shows multiple activations under one runtime ID, report those observations once as shared runtime telemetry. Leave dispatch-level observed model, effort, request counts and comparisons unknown. Do not assign requests to individual activations by timing or manufacture a dispatch record. Keep parameters confirmed by the original Agent call hook visible when they can be reliably attributed to that call.

Add a fail-first regression through the normal report path that checks both JSON and Markdown. Confirm the shared request count appears once, and retain coverage for a single attributable activation and for recorded resumes. Check whether follow-up export windows can hide an earlier activation. Use available task-wide lifecycle evidence to identify shared runtimes while keeping request counts within the export window.

**Verify and deliver**

- Preserve the prior follow-up records. Append the reproduction, decisions, regression results, independent review and a numbered outcome. Refresh the telemetry report and record its coverage.
- Run scoped tests during the fix and the full required checks on stable content. Keep the agreed profile behavior and replacement-ID validation in scope only for regression verification.
- Update PR #9’s description to explain the final attribution rule, report validation and link to the new outcome. Follow the workflow’s draft and readiness rules. Push to the existing branch without force, verify both required Linux and Windows checks on the final commit, then recheck the head before marking the PR ready. Leave the merge for me.

Finish with the PR link, final commit, regression results, final CI status and audit links.
