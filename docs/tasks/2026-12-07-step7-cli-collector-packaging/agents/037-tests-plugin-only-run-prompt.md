# D037: W-tests (resume), run the round 3 tests

D035 has joined (agents/035-impl-plugin-only-store-result.md). I2 changed only tools/cli/lifecycle.mjs: a new
`pluginStoreDir(ctx, state)` used by `recoveryPreflight`, `initPreflight`, `switchPreflight` (update and rollback),
both `check` branches and `doctor`. In `doctor` a resolution error and an incompatible layout are problems
(warnings; doctor exits 1 when it has problems). I2's manual check produced `audit-store-unresolved` with
`KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` set to different stores.

You are the only runner. Run `tests/kordrun-plugin-only.test.mjs` and `tests/kordrun-guard.test.mjs` (serially), then
`tests/kordrun-cli.test.mjs` and `tests/compat.test.mjs` as regression for the changed preflights. Fix test-side
mistakes only, in your own new file; never weaken an assertion to pass. If the product disagrees with decision 010,
report it with the evidence instead of changing the test. Pin `doctor`'s exit code now that the behaviour is known.
Do not commit. Keep your turns few.
