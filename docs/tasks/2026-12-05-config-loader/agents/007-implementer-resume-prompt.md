# D007 — implementer (resume of W-implementer) — join fix

The test writer's integrated focused run (agents/006-test-writer-resume-result.md) has one failure attributed
to the implementation: test `T-08 a launch-argument delivery_mode entry is refused with the must-contain
phrase (task.source)`. Plan rev 3 must-contain table row T-08 requires the substring
`only local-commit, only from a user instruction`; tools/workflow/config-loader.mjs (task.source branch for
kind 'delivery', ~line 897) emits `delivery can be narrowed only to local-commit, only from a user instruction`.

Reword that problem text so it contains the exact phrase (e.g. `delivery mode: only local-commit, only from a
user instruction`), keeping code, expected and fix unchanged. Owned file only: tools/workflow/config-loader.mjs.
Then run `node --test tests/config-loader.test.mjs` once (the test writer is finished; you are the sole runner
now) and report the command and counts. Coordinator decision recorded: task-file `sources[].label` stays the
bare repository path (contract §10 "path label"); no change.
