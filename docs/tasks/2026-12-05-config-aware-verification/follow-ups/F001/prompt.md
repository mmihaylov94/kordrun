/kordrun:follow-up

Continue the configuration-aware verification and delivery task on PR #7:
https://github.com/mmihaylov94/kordrun/pull/7

Use the existing task audit at docs/tasks/2026-12-05-config-aware-verification/ and the PR’s existing branch. This message includes the command and complete request; start the follow-up directly.

Fix the three review findings below, add meaningful regression tests, refresh the audit and PR description, and ensure all required CI checks pass on the final head. Do not merge.

Follow the current follow-up workflow. Reuse available agents and their context; record replacement agents honestly if their sessions are unavailable. Parallelize independent work with clear file ownership. Keep one verification runner per checkout and preserve the full audit, including this request, decisions, agent prompts/results, review dispositions and a numbered final outcome.

1. Enforce required-check provider identity

tools/workflow/ci-readiness.mjs currently reduces GitHub requirements to check names. It records ruleset integration_id values without enforcing them, and legacy protection can also specify app_id.

Reproduced failure: requirements specify the GitHub Actions provider, but successful generic StatusContext entries with the same names satisfy them. The evaluator reports ready.

Preserve applicable provider constraints through normalization and evaluation. Gather the additional GitHub observations needed through the normal permission-checked shell workflow; do not add networking to the pure evaluator or tests.

A same-name result from the wrong provider must not satisfy a provider-bound requirement. Missing or inaccessible provider evidence must produce an explicit non-ready result. Preserve the supported semantics for requirements that do not restrict the provider, and handle both rulesets and legacy protection.

Add regression tests for correct, wrong and missing provider identity, including same-name results from different providers. Update the documented input format and remove the claim that provider enforcement is deferred.

2. Handle every applicable workflow result explicitly

The applicable-workflow loop currently handles missing, pending and failing runs, but skipped, neutral and unrecognized results can fall through.

Reproduced failure: an applicable workflow has a skipped run on the intended head, emits no checks, has an empty expected_checks list and has no exclusion explanation. The evaluator reports ready.

Ensure every normalized workflow result has an explicit disposition. Skipped or neutral results require recorded, justified non-applicability and cannot satisfy an unmet required check. Unknown or insufficient evidence must remain non-ready.

Do not reject empty expected_checks categorically merely to conceal this bug. Preserve legitimate workflow cases while requiring sufficient evidence.

Add regression tests covering skipped, neutral and unknown workflow results, with and without emitted checks, applicable requirements and valid exclusion evidence.

3. Preserve literal arguments under Git Bash

tools/workflow/command-render.mjs quotes arguments but does not prevent Git Bash/MSYS argument conversion when invoking native Windows programs.

The existing shell probe changed /probe-leading-slash into C:/Program Files/Git/probe-leading-slash and accepted the conversion as a passing result. This does not meet the task’s literal-argv requirement.

Implement a narrowly scoped solution that preserves the validated argv under Git Bash. If a case cannot be supported reliably, reject it with a clear diagnostic instead of silently rewriting its arguments.

Do not change global environment settings. Preserve correct cwd handling, loader validation, Windows batch restrictions, extra_args validation, permission boundaries and exit-status propagation.

Strengthen real-shell regression tests to assert exact received arguments. Cover leading-slash values and other relevant conversion patterns using harmless fixtures. Keep PowerShell and Linux behavior covered. Update the contract and documentation to describe the actual behavior; do not weaken the requirement by documenting conversion as acceptable.

Verification and review

- Reproduce each issue before fixing it and preserve the evidence.
- Use scoped tests during repairs. Run the full required checks once the integrated content is stable; repeat only when subsequent changes invalidate that evidence.
- Have the implementation independently reviewed and resolve blocking findings.
- Keep observed results separate from inferred or unavailable coverage.
- Do not modify the installed plugin, global settings, collector, Dayflow or CI protection rules.

Audit and delivery

- Append follow-up records and a numbered outcome report; preserve prior evidence and outcomes.
- Refresh the telemetry report using the existing capture/reporting process. Record its coverage and limitations without inventing agent attribution or timing.
- Update the existing PR description around the final implementation, actual validation and remaining limitations. Remove stale pending-hosted-confirmation wording and link the latest outcome.
- Return the PR to draft before publishing revisions if required by the workflow.
- Commit only relevant changes, push to the existing PR branch without force, and verify all required Linux and Windows CI checks pass on the final head.
- Recheck the PR head immediately before marking it ready. Do not merge.

Finish with the PR link, final commit, fixes and regression results, final-head CI results, audit/outcome locations, and any remaining blockers or decisions.
