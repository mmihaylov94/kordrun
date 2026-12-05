# D007 — test writer T1 (new) — integration tests for configured startup/resume

Task: docs/tasks/2026-12-05-config-aware-startup (branch feat/2026-12-05-config-aware-startup).
Plan: agents/004-planner-resume-result.md (final, revision 2). Read §3, §5, §6 and §8 fully; §8
RT-01…RT-25 is your test list. Request: prompts/001.md (verification section).

Role: kordrun:test-writer. Owned files (edit nothing else):
- tests/config-runtime.test.mjs (new)
- tests/runtime-fixtures.mjs (new)
- tests/plugin.test.mjs (update old refusal texts :94/:99, CRLF copy :53-59 to include new
  modules/schema/package.json, launch_arguments, no `root` in start output)
- tests/config-contract.test.mjs (invert the artifact assertion :457-463 per plan §8 "Also";
  update the test file list :445)
- package.json — only the `scripts.test` line, to add the new test file if needed

Two implementers are writing the code concurrently against the frozen §6 interfaces (I1:
plugin-runtime/start-task/project-context; I2: task-record/audit-report/agent-audit/fingerprint/
plugin-package). Write tests against the plan's interfaces and exact messages; prefer driving the
runtime CLI (`node tools/workflow/plugin-runtime.mjs ...`) in isolated temporary repositories with
a bare remote named `upstream`, default branch `trunk`, tasks.root work/audit, scratch .scratch
(ignored), prefixes feature/ fix/, protected [release]. Follow existing test conventions in
tests/plugin.test.mjs and tests/config-fixtures.mjs. Never touch ~/.claude, real services or the
network; use temporary Claude homes for RT-20. Assertions must be meaningful; never weaken them to
pass. Symlink cases skip on EPERM like existing tests.

Do not run test suites yet: the code is not ready and you are not the designated runner until the
writers join. You may syntax-check your files (`node --check`). When the coordinator tells you the
implementation has joined, you will be resumed to run your suites and finish coverage. Report:
the test list mapped to RT ids, any plan ambiguities you had to interpret, and expectations that
depend on exact message text.
