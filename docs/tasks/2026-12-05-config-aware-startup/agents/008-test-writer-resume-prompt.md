# D008 — test writer T1 (resume of W-tests) — integrated run and coverage completion

Writers have joined. You are now the sole check runner for this snapshot. Read the implementation
reports: agents/005-implementer-i2-result.md and agents/006-implementer-i1-result.md (exact
messages, deviations, extra exports). Coordinator decision D-03 (decisions.md) confirms your
update-ref rewind form; I1 implemented it.

Run, from the repository root:
  node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs
  node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tests/config-loader.test.mjs tests/package.test.mjs

Then:
- Fix test-side problems in your owned files only (wrong guessed shapes/texts where the
  implementation matches the plan or an accepted deviation). Never weaken an assertion that
  encodes a plan requirement to make it pass.
- For each failure caused by the implementation diverging from the plan (§3, §5, §6, D-03), do not
  change the code: list it with test name, expected vs actual, and the plan section.
- Note I1 deviation 1 (enforced-setting refusal before the switch, message "the selected
  base/branch changes enforced configuration (<fields>)…"): RT-07(d) prefix/root cases may now be
  refused by this check rather than by the loader; assert the observed behavior if it satisfies the
  plan's safety requirement (no mutation, no leaks).
- Re-run until stable. Report: exact commands, pass/fail/skip counts per command, remaining
  implementation defects (if any), changes you made, and anything untested.
