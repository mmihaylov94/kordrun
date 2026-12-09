# D006 — kordrun:implementer (W-impl-a), phase implement, mode new

Task `docs/tasks/2026-12-08-verification-reuse-stall-detection`, worktree `c:\Users\mmiha\Programming\kordrun-verification`
(branch `feat/2026-12-08-verification-reuse-stall-detection`). Work only in this worktree.

Plan: `agents/005-planner-revision-result.md` (revision 005). You are **Implementer A**: §2 (config schema v2),
§3 (verification route, reuse, evidence v2, `verify select --prior/--context`, `verify check` output), §4 (device
section), and the package lists, with the exports and import rules in §7.1.

Owned files (edit only these):
- `tools/workflow/config-loader.mjs`, `tools/workflow/config-schema.mjs` (only if a keyword is missing)
- `docs/workflow-config/project-config.v2.schema.json` (new; v1 schema stays byte-identical)
- `tools/workflow/verification-route.mjs` (new), `tools/workflow/device-scope.mjs` (new)
- `tools/workflow/verification.mjs`
- `scripts/plugin-package.mjs` (add `verification-route.mjs`, `device-scope.mjs`, `progress.mjs` to the runtime list
  and the v2 schema to the asset list; `progress.mjs` is written by Implementer B in parallel)

Not yours: tests (the test writer owns every file under `tests/` and `package.json`), `progress.mjs`,
`task-record.mjs`, `plugin-runtime.mjs`, `audit-report.mjs` (Implementer B), docs (later). If `plugin-runtime.mjs`
must change for `verify select --prior/--context` to reach `verifyMain` (check how it forwards `verify` arguments),
do not edit it: state the exact change needed in your report and the coordinator routes it to Implementer B.

Settled contracts you must honor: the effective-resolution fields in §2.4 (v1 byte-identical, no new loader export —
`tests/config-contract.test.mjs` asserts the export list), the reason and diagnostic codes in §3.2, §3.5 and §4
verbatim, the evidence v2 field list, v1 evidence checks unchanged, verdict values unchanged. Confirm whether
`delivery.mjs` and `ci-readiness.mjs` read any evidence field beyond status/verdict/exit and report it.

Verification you may run: targeted `node --test` of existing test files touching your modules
(`tests/config-loader.test.mjs`, `tests/config-contract.test.mjs`, `tests/verification.test.mjs`,
`tests/config-runtime.test.mjs`) to confirm nothing regressed beyond the assertion changes listed in plan §7.4 (those
are the test writer's to make; expect exactly those to fail). Do not run `npm run check` or the full suite; another
writer works in parallel. Report: files changed, exported signatures as implemented, deviations from the plan with
reasons, commands run with results, and limitations.
