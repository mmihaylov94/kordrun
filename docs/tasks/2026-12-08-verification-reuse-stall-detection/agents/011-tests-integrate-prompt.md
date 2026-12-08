# D011 — resume W-tests: integrated coverage pass (all writers joined)

Both implementers have finished; their reports are `agents/010-impl-a-result.md` (Implementer A) and
`agents/007-impl-b-result.md` (Implementer B). Read their "Exports as implemented" and "Deviations" sections and align
your tests with the implemented behavior where the deviation is justified; where you believe an implementation is
wrong against the plan, keep the assertion and report it as a suspected defect with evidence instead of weakening it.

Specific items:
1. AC12 collector clause is restated by coordinator decision C10 (`plan/006-decisions.md`): collector status alone
   never changes the classification, and adding collector observations never makes a result more alarming. Test that
   form.
2. Implementer B noted its smoke run read the machine's real user audit store via `userStoreDir`. Your
   `progress-runtime` tests must isolate the store exactly as existing tests do (see the guard pattern in
   `tests/outcome-record.test.mjs` / `tests/profile-report.test.mjs` / `tests/legacy-capture.test.mjs`), never touching
   the user's real data directories.
3. `appendProgressStates` needs a git repository (task lock); build fixtures accordingly.
4. AT-12 in `tests/verification.test.mjs` must pass with both implementers' modules (Implementer A reported a
   remaining failure on "task-record.mjs never refers to progress.mjs"; Implementer B reports that is now satisfied —
   confirm).

You are now the only writer. Run each of your new test files plus `tests/verification.test.mjs`,
`tests/plugin.test.mjs`, `tests/plugin-install.test.mjs` and `tests/config-loader.test.mjs` with `node --test`, one
invocation, at the end (not `npm run check`; the check runner runs the full suite next). Budget: stop before the cap
and return the report (files, AC coverage map, existing assertions changed with reasons, commands and results,
suspected implementation defects with evidence).
