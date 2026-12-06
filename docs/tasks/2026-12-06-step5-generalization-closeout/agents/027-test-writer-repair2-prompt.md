Repair round 2 (the last one) for W-tests. Review: agents/023-reviewer-round2-result.md; dispositions: decisions.md
D-07. Your rows: the E-05, DE-L1/DE-L2 and LC-01b parts of R2-10, and R2-11. Change no product code.

Ownership: tests/dayflow-live.test.mjs, tests/dayflow-equality.test.mjs, tests/legacy-cli.test.mjs,
tests/step5-fixtures.mjs, a new tests/historical-resume.test.mjs with fixture data under tests/fixtures/ (new
directory), and the `test` script line in package.json (add the new file only). W-impl-a is editing task-record,
project-context, plugin-runtime, ci-inventory, override-runtime/ci-inventory/config-runtime/verification tests at the
same time: do not edit those.

- E-05: match command tokens exactly per command (argv arrays), not by substring over joined text.
- DE-L1/DE-L2: when KORDRUN_DAYFLOW_CHECKOUT is set, a missing file or missing `PROFILES` export fails the test
  instead of skipping a check; DE-L1's max_turns must come from the agent definitions, not fall back to the config.
- LC-01b: hosted CI uses a shallow checkout without 1a044c8. Capture the unconfigured legacy CLI output of the
  1a044c8 runtime once (you may read `git show 1a044c8:<path>` locally) into a committed golden fixture and compare
  the candidate against it, so the test runs in CI; keep the live git comparison as an extra when the commit exists.
  Scrub any machine path from the fixture (use placeholders the test substitutes).
- R2-11: create one configured task with the 1a044c8 runtime in a temporary repository (copy the old runtime's files
  from `git show 1a044c8:...` into a temp dir and run its `start`), commit the resulting task folder as static fixture
  data (no machine paths, no secrets), and test that the candidate's `resume` reports it unchanged and records nothing
  new. Keep the fixture minimal.

Run your files with `node --test` (you are not the full-suite runner). No commit or push. Report the changes, the
fixture provenance (exact commands), and the scoped results.
