# D028: implementer B (resume): follow-up F001, findings R-1 and R-2 (ci-readiness)

Follow-up F001 on PR #7. Read follow-ups/F001/plan.md (sections R-1 and R-2; the interfaces there are
settled) and follow-ups/F001/evidence/001-reproductions.md (findings 1 and 2, reproduced with
`repro/repro-ci.mjs`). Paths are relative to the task directory.

Assignment, in `tools/workflow/ci-readiness.mjs`:
- **R-1:**
  - Add the optional `check_runs` source to the bundle, validation and normalisation. Accept an
    object `{check_runs:[...]}` or an array of such pages from `--paginate --slurp`.
  - Keep the provider for ruleset `integration_id` and legacy `app_id`, in both the branch and admin
    shapes. Legacy `contexts` strings mean any provider.
  - Expose `required_set.requirements`.
  - Evaluate provider-bound requirements exactly as the plan states. The reason codes are
    `provider-evidence-missing`, `provider-evidence-unreadable` and `check-provider-mismatch`; a
    matching run that fails is blocked and one that is pending is pending.
  - Requirements without a provider keep today's semantics exactly.
- **R-2:**
  - Give every applicable-workflow run result an explicit disposition. The reason codes are
    `workflow-run-unrecognized` and `workflow-run-skipped-without-exclusion`, with failed, pending and
    missing unchanged.
  - Add workflow exclusions `{workflow, reason}`, with the validity diagnostics described in the plan
    (exit 2). A workflow exclusion never satisfies a declared or required check.
  - Make sure no unrecognised effect can fall through to ready anywhere.
  - An empty `expected_checks` with all-successful runs stays ready.
- **`plugin/skills/ci/SKILL.md`:** add the `check_runs` observation command and the workflow
  exclusion form to steps 1 and 2. Keep everything else.

Ownership: `tools/workflow/ci-readiness.mjs` and `plugin/skills/ci/SKILL.md`. Do not edit tests; the
test writer (D029) is writing regressions against these interfaces in parallel. If you must deviate
from an interface, say so precisely in your report.

Scoped check: `node --check`, then rerun a scratch copy of `repro/repro-ci.mjs` (it imports by relative
path, so place it under `.kordrun/f001/`). F1a, F1b and every F2 case must now be non-ready with the
expected codes. Add your own quick inline cases for correct-provider success and for an unrestricted
requirement. Do not run the full test files; the test writer runs them after you join.

Report the changed behaviour, the codes, any deviation and the scoped results. Budget: about 20 tool calls.
