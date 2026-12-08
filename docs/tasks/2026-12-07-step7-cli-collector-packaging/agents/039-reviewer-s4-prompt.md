# D039: W-reviewer (resume), targeted review of repair round 3 (S4)

After your D031/D032 gate closed on S3, acceptance found a product gap (evidence/011-acceptance-attempt2.md):
plugin-only installations never checked the audit store layout. The user authorized one extra repair round
(clarifications/002-plugin-only-layout-gap.md; scope in decisions/010-repair-round3-plugin-only-store.md). The acceptance
harness also needed fixes (evidence/010, decisions/009). S4 is commit a20d5ff, fingerprint
`770372242ea38cbbf30e193e5628051760a4fed83666b7858d0b100162b9faf0`.

Review `git diff 0d6df93 a20d5ff -- . ':!docs/tasks'`, read-only. Reports: agents/035 (I2), 036/037 (tests), 038 (docs),
033/034 (harness).

1. Does `pluginStoreDir` in tools/cli/lifecycle.mjs implement decision 010 at every call site, without changing the
   collector path? Note it is also used by `recoveryPreflight` (a pending record before init, update, rollback, remove
   and recover): can a store resolution error now block `remove` or `recover` of a plugin-only installation, and is that
   acceptable compared with the collector path?
2. Test quality of tests/kordrun-plugin-only.test.mjs: real assertions, no weakening, both platform values.
3. The harness changes in scripts/acceptance/step7-tarball.mjs (fresh-connection HTTP, `check` locations, T4 after the
   store exists, `report` flag): do they keep every check honest (no hidden retries, nothing turned into a pass)?
4. Docs accuracy of the D038 changes against the code (decision 008 minors 2-3, nit 1; decision 010).

`npm run check` on S4 is running on Windows and WSL; I will send the results. Do not close the gate before you have them.
Rank findings blocker, major, minor or nit, with evidence. Keep your turns few.
