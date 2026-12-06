/kordrun:follow-up docs/tasks/2026-12-06-configuration-aware-agent-profiles

Continue the configured agent profiles task on PR #9 (https://github.com/mmihaylov94/kordrun/pull/9). Use the existing PR branch and task audit. This message includes the command and full request. Start the follow-up directly.

Fix the two audit defects below, add regression tests, append the follow-up audit and update the PR description. Keep the agreed model, effort and turn-limit behavior.

**1. Reject a replacement result that reuses the old runtime ID**

The normal recorder reproduced this bug. The planner’s effort changed, `dispatch-profile` returned `replacement-required`, and the replacement dispatch was recorded with its runtime ID still unknown. The recorder then accepted a completed replacement result carrying the original worker’s runtime ID. Both results appeared under the same runtime identity.

Preserve the previous runtime identity so the recorder can validate the result when the replacement’s ID first becomes known. Reject reuse of the previous ID before appending the result or updating the audit views. Preserve the logical worker ID and accept a valid replacement with its own runtime ID. Keep legitimate resumes and historical records readable.

Add a regression through the normal recorder that reproduces the failure after a real config change. Confirm the rejected result leaves the audit unchanged and a corrected result can still be recorded.

**2. Keep shared runtime telemetry from appearing as a dispatch observation**

The report joins telemetry by runtime ID and copies the shared values into each dispatch row. I reproduced an original call with model and effort telemetry followed by a recorded resume that never ran. The resume still showed the original call’s model and an effort match.

Keep shared runtime telemetry visible as shared evidence. Populate per-dispatch observations and comparisons only when the evidence can be reliably tied to that dispatch. Otherwise show them as unknown, including in the JSON export. A recorded dispatch or result alone does not establish which model or effort ran. Preserve the distinction between configured values, settings prepared for the call, parameters confirmed by hooks, and runtime observations.

Add regressions for a resume that never runs, a completed resume with telemetry available only for the original call, and a call with attributable telemetry. Cover the JSON and Markdown views and confirm shared request counts remain readable without being counted twice.

**Verify, audit and deliver**

- Reproduce both defects before fixing them. Save the evidence, reuse available agents, and record any replacement honestly. Use scoped tests during repairs and run the full checks on stable content. Have the changes independently reviewed.
- Append the follow-up records, decisions, regression evidence and a numbered outcome. Refresh the telemetry report and describe its coverage and limitations. Preserve the original audit.
- Update the existing PR description with the final fixes, actual test results, remaining runtime limits and a link to the new outcome. Keep fixture coverage distinct from live Claude observations.
- Follow the workflow’s draft and readiness rules. Commit and push to the existing PR branch without force. Verify that both required Linux and Windows checks pass on the final commit, then recheck the head before marking the PR ready. Leave the merge for me.

Finish with the PR link, final commit, regression results, final CI status and audit links.
