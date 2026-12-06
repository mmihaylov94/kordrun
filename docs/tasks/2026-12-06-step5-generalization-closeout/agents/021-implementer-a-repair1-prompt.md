Repair round 1 (of at most 2) for W-impl-a. The independent review is in
docs/tasks/2026-12-06-step5-generalization-closeout/agents/020-reviewer-continue-result.md; the dispositions are in
decisions.md D-05. Fix exactly your rows: S1, S2, S3, M1, M5, M6, M7, M8. Do not change other behaviour.

Ownership for this round (W-tests is idle; its files listed here move to you for this round only):
tools/workflow/ci-inventory.mjs, ci-readiness.mjs, task-record.mjs, plugin-runtime.mjs, project-context.mjs,
start-task.mjs; tests/ci-inventory.test.mjs, tests/ci-readiness.test.mjs, tests/ci-fixtures.mjs,
tests/override-runtime.test.mjs, tests/legacy-cli.test.mjs; plugin/docs/WORKFLOW.md and plugin/skills/ci/SKILL.md only
for the new `name` decision wording. W-impl-b is working at the same time on machine-local.mjs, config-loader.mjs,
collector.mjs and their tests: do not edit those files. The task folder docs/tasks/** is the coordinator's.

Required behaviour:
- S1: in the inventory, `push` applies to the head only through its branch filter. Derive "not applicable" only when every
  listed branch is a literal without glob characters (`*?[]!` or a leading `!`) and the task's head branch is not in
  the list; derive "applicable" when it is listed; `branches-ignore`, globs, or an unknown head branch are
  undeterminable. Pass the head branch from ci-readiness (take it from what the bundle or task already carries; do not
  add a git call that changes anything). Tests for each branch.
- S2: a failure between writing the task-override record and the config-resolution record must leave a state that a
  retried `override` or the next `resume` recovers without anyone deleting evidence by hand, and the recorder must not
  treat the half-written state as applied. Choose the order or adoption rule; keep records immutable and hash checks
  intact. Regression test that injects the failure.
- S3: in start-task.mjs, machine-file diagnostics for the executable (pointer `/claude_executable` from
  machine-local.mjs) must count as relevant. Add tests that call `startConfigured` with an injected `runClaude`
  covering KORDRUN_CLAUDE_EXECUTABLE, DAYFLOW_CLAUDE_BIN and the machine file (via KORDRUN_MACHINE_FILE with the test
  guard on), the version probe, and the error after a failed launch. No real Claude launch.
- M1: machine-local resolver errors get their own headline naming the machine-local source (environment variable
  names or the machine file), never "kordrun.config.json is invalid"; values are never printed.
- M5: workflow and job names that are plain scalars which YAML would type as non-strings (numbers, booleans, null,
  the same guard as matrix values) are undeterminable.
- M6: allow a decision `{file, fact: "name", name, note}` (follow the existing decision shape) only for a workflow whose
  name is undeterminable; it is echoed with the `decision: ` note prefix; a name decision for a derived name is exit 2
  like the other derived-fact decisions. Document in plugin/docs/WORKFLOW.md and the ci skill.
- M7: in stripComment, a quote starts a quoted scalar only at the start of the value (after `key: ` or `- `), not in the
  middle of a plain scalar. Regression test with `name: a-'b #c'`.
- M8: read workflow blobs as raw bytes (no trimming), decode strictly as UTF-8 (invalid makes the file unreadable, so
  applicable facts stay unverified), and apply the size limit to the raw bytes.

Verification: run only scoped tests for the files you touched (`node --test` on them); do not run the full suite (the
coordinator is the sole full-check runner). Do not commit or push. Report: the change per finding with file:line, any
interface deviation, the scoped commands with pass/fail counts, and anything you could not do.
