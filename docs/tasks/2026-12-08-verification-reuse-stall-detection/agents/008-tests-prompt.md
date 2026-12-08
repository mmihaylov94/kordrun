# D008 — kordrun:test-writer (W-tests), phase implement, mode new

Task `docs/tasks/2026-12-08-verification-reuse-stall-detection`, worktree `c:\Users\mmiha\Programming\kordrun-verification`
(branch `feat/2026-12-08-verification-reuse-stall-detection`). Work only in this worktree.

Plan: `agents/005-planner-revision-result.md` (revision 005). Write the tests in §7.4 against the settled interfaces
in §2–§5 and §7.1–§7.2, covering acceptance criteria 1–17 in §8 (AC 18 is the final run, not yours):

- New files: `tests/config-v2.test.mjs`, `tests/verification-route.test.mjs`, `tests/device-scope.test.mjs`,
  `tests/progress-classifier.test.mjs`, `tests/progress-runtime.test.mjs`, `tests/verification-dayflow-shape.test.mjs`,
  `tests/verification-v2-fixtures.mjs`; add the new test files to `package.json` `scripts.test` (that list only).
- Existing assertions you may change, exactly as listed in §7.4 (AT-12 import map and hook-path `forbidden` list in
  `tests/verification.test.mjs`, `RUNTIME_FILES`/`ASSET_FILES` in `tests/plugin-install.test.mjs`, the copy list in
  `tests/plugin.test.mjs`, `tests/config-loader.test.mjs` `[1, 2]` and R-03a literal `'3'`), plus any other test that
  uses `schema_version` 2 as "unsupported" (search for it). Extend; never weaken an assertion.

Required themes (the user asked for these explicitly): overlapping checks (coverage), evidence reuse and
invalidation (one input changed per case), scoped vs expanded device checks, and stall detection with deterministic
clocks (fixed `now`, never real time or sleeps). The Dayflow-shaped test builds a self-contained temporary git
repository with Dayflow's command set as a v2 config (`android-build` covers `android-host-tests` and
`android-shared-check`, not `android-assemble-debug`) and asserts the route counts in the AC 17 table, plus the three
device fixtures. Tests must never read `c:\Users\mmiha\Programming\Dayflow`, use real services, Claude sessions,
credentials, or the network. Use isolated temporary directories, following the patterns in existing tests (for
example `tests/verification.test.mjs`, `tests/config-runtime.test.mjs`, `tests/outcome-record.test.mjs`).

Implementers A and B are writing the modules in parallel, so most new tests will fail until they join. Do not run
the full suite or `npm run check`. You may run `node --test` on your own new files once the module they import exists,
to catch test bugs; report which failures are expected because a module is still missing. At the end, report: files
written, the AC each test covers, existing assertions changed with reasons, commands run with results, and anything
in the plan you found ambiguous (state the assumption you tested).
