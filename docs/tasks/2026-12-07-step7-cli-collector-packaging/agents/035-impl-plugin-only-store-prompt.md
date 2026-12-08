# D035: W-impl-collector (resume), repair round 3: audit store compatibility for plugin-only installations

The user authorized one extra repair round (clarifications/002-plugin-only-layout-gap.md). Read
evidence/011-acceptance-attempt2.md (the gap) and decisions/010-repair-round3-plugin-only-store.md (the settled
behaviour you implement; the test writer writes tests against it in parallel).

The gap: with no collector component, the compatibility check gets a null data directory: `check` at
tools/cli/lifecycle.mjs:1308 (installed, `state.collector` null) and 1343 (`--no-collector` before init), `update` at 488,
`init` at 609 (`plan.loc` null) and `rollback` at 790, and `doctor` at 1426. So a plugin-only installation never refuses
an incompatible audit layout.

Implement decision 010 points 1 to 5 in `tools/cli/**` only. Reuse `machineDir` / `resolveAuditDataDir` and the existing
`audit-store-unresolved` refusal. Do not add flags to `update` or `rollback`. Keep the collector path unchanged.

Verify with scoped runs only (for example `node --test tests/compat.test.mjs tests/kordrun-guard.test.mjs` and a quick
manual check). Do not run the heavy CLI suites; the test writer runs them after you join. Do not commit. Report the
diff summary, every call site you changed, and anything you could not settle. Keep your turns few.
