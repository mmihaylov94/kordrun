# Test writer resume (D010, W-tests, resume): finish Phase 1

Answers to your interface questions (agents/009-tests-result.md):
1. Driving the CLI with the preload is fine. Implementer B's exported API will be reported at join;
   adapt then.
2. Your batch assumptions match the plan; any deviation reported by implementer A will be relayed.
3. Device flow: keep step 1 with planned cases through --annotations (expanded scope, no runs) giving
   `incomplete`; that satisfies criterion 17 ("not passed"). Do not require a null-device step 1.
4. Accept both path forms; keep withheld/summary/shell_executable assumptions until B reports.

Now write the remaining Phase 1 files: tests/ci-wait.test.mjs (criteria 26-29, including the static
template/no-spawn guard), the criterion 30 suite edits (tests/verification.test.mjs guard regex and
allowed-import lists, hook-path forbidden list, artifact list; tests/plugin.test.mjs;
tests/plugin-install.test.mjs count; package.json test script list), then
tests/bookkeeping-replay.test.mjs (criterion 31, plan section 4). Priority in that order. Do not run the
suites yet (implementation not joined); node --check only. If you near the turn limit, leave every file
syntactically valid and report precisely what remains.
