# D006 — implementer A (new) — verification, rendering, runtime wiring

Task: docs/tasks/2026-12-05-config-aware-verification, branch feat/2026-12-05-config-aware-verification.
Plan = revision 1 (agents/002-planner-resume-result.md) + revision 3 delta
(agents/005-planner-revision-result.md, which wins where they differ) + decisions.md (U-1, U-2, K-2,
critique dispositions). Request: prompts/001.md.

## Ownership (edit only these)

- new `tools/workflow/command-render.mjs` (plan §6.1; PowerShell form exactly as R3.3; POSIX form;
  Git Bash `C:/…` cwd; pure, no child_process)
- new `tools/workflow/verification.mjs` (`verifyMain(args, deps)` with `context`, `select`, `check`;
  `checkEvidence` reused by ci-readiness through deps; AC1–AC8 as amended in R3.2; exit scheme F7;
  must call `resolveCommandArgv` on the live config from `taskConfiguration`; never render from
  resolution evidence; no child_process)
- `tools/workflow/plugin-runtime.mjs`: `taskConfiguration`, `preconditionError`, `listBranchTasks`,
  `readTaskFile`, `taskFileExists`, dynamic-import wiring for `verify`, `delivery-context`,
  `ci-readiness` (R3.4), precondition → stdout JSON + exit 3, help/usage text. Existing commands keep
  their behaviour and exit codes; hook path must load none of the new modules nor the loader.
- `tools/workflow/task-record.mjs`: add the `openItems` export only (no format change).
- `tools/workflow/project-context.mjs`: update `UNMIGRATED` accurately (remove only what is delivered:
  shell rendering, CI readiness evaluation; keep "commands are never executed by the runtime"
  wording true; keep every undelivered item).
- `scripts/plugin-package.mjs` (`runtimeFiles` gains the four new modules), `package.json` (`test`
  script gains: tests/command-render.test.mjs tests/shell-probe.test.mjs tests/verification.test.mjs
  tests/delivery-context.test.mjs tests/ci-readiness.test.mjs — the test writer creates them).
- `plugin/skills/test/SKILL.md`: configured path (verify context → decisions → runner runs
  `verify select` itself → one rendered line per shell call, foreground, sequential → evidence →
  `verify check`, quote `evidence_sha256`); never echo rendered lines/absolute paths into prompts,
  results or evidence; Bash-tool `cd` persistence; m9 config-edit path; unconfigured path unchanged.
  Keep the file compact like the other skills.

Implementer B concurrently owns `tools/workflow/ci-readiness.mjs`, `tools/workflow/delivery.mjs` and
plugin/skills/{commit,ci}/SKILL.md; it imports nothing of yours and receives `deps`. The test writer
owns the new tests/*.test.mjs and fixtures. Do not edit their files or any docs/ file. Do not touch
config-loader.mjs, .github/, the installed plugin under ~/.claude, or global settings.

## Verification

Run only scoped checks on your own work: `node --test tests/config-runtime.test.mjs
tests/plugin.test.mjs tests/package.test.mjs tools/workflow/workflow.test.mjs` (existing behaviour),
plus quick ad-hoc node scripts in the scratch dir `.kordrun/` if useful. Do not run `npm run check`
or the new test files (the test writer may be running them). Never execute example configurations or
Gradle.

## Report

Changed files, implemented interface (exact exported signatures and any deviation from R3.4/R3.5 —
avoid deviations; if unavoidable, state them precisely so B and the test writer can adapt), scoped
check commands and results, known limitations. Keep it compact.
