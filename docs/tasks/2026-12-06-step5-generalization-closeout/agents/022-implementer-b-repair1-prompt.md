Repair round 1 (of at most 2) for W-impl-b. The independent review is in
docs/tasks/2026-12-06-step5-generalization-closeout/agents/020-reviewer-continue-result.md; the dispositions are in
decisions.md D-05. Fix exactly your rows: M2, M3, M4. Do not change other behaviour.

Ownership for this round: tools/workflow/machine-local.mjs, config-loader.mjs, collector.mjs,
tools/workflow/collector.test.mjs, tests/config-loader.test.mjs, tests/machine-local.test.mjs,
tests/rename-compat.test.mjs (the last two move from W-tests to you for this round only). W-impl-a is working at the
same time on ci-inventory.mjs, ci-readiness.mjs, task-record.mjs, plugin-runtime.mjs, project-context.mjs,
start-task.mjs and their tests: do not edit those files. The task folder docs/tasks/** is the coordinator's.

Required behaviour:
- M2: `machineDefaults` (or its caller contract) must not make every configured runtime command throw because both the
  Dayflow and the Kordrun default collector directories exist. The runtime does not use that directory, so for the
  loader input that default is omitted with a warning (labels only) instead of throwing; the collector's own
  resolution keeps `ERR_KORDRUN_STORE_CONFLICT`. If project-context.mjs would need a change, tell the coordinator
  instead of editing it. Tests for both sides.
- M3: one shared same-path rule for the KORDRUN_*/DAYFLOW_* pair in machine-local.mjs and config-loader.mjs: lexical,
  after path normalization, case-insensitive on Windows, no realpath. Export it from one place if the hook-path import
  rule allows (machine-local.mjs may import only node:* and config-json.mjs; the loader may import machine-local.mjs
  only if that keeps the loader's purity tests passing; otherwise duplicate with a test that pins both agree). Test
  both paths with an equal pair, a case-different pair on Windows semantics, and a different pair.
- M4: collector install refusal and mismatch messages name variables and sources, never a value that came from the
  environment or the machine file (a value the user passed as a flag may still be echoed, as RC-11 already allows).
  Tighten RC-11 so a mismatch from KORDRUN_AUDIT_HOME does not print the value.

Verification: scoped tests only for the files you touched (`node --test` on them, with DAYFLOW_REQUIRE_OVERRIDES=1
where the collector tests need it); do not run the full suite. Do not commit or push. Report: the change per finding
with file:line, deviations, the scoped commands with pass/fail counts, and anything you could not do.
