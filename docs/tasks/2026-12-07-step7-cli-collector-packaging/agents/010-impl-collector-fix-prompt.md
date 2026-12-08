# D010 implementer resume: wave 2 fixes (W-impl-collector)

Same ownership as D006. Fix these, run targeted tests, and report.

1. **Recover first (defect from W-tests, agents/008-tests-resume-result.md).** With a pending record present,
   `init`, `update`, `rollback` and `remove` must run recovery under the lock first and then stop with outcome
   `recovered-finished|recovered-restored` (R2 D3), instead of being refused by the read-only preflight (today
   `switchPreflight` refuses `plugin-unmanaged-version` before recovery). The read-only preflight must tolerate a
   pending record (skip the component checks that recovery will reconcile; still refuse guard, usage and
   compatibility problems that recovery cannot fix). Check init and remove for the same ordering problem. The
   failing regression is `tests/kordrun-recovery.test.mjs` "any other mutating command first recovers an
   interrupted update…".
2. **decisions/004-implementer-open-questions.md.** (a) `update` refuses `use-rollback` only when the CLI's base
   version has lower semver precedence than the active release's base version; re-applying a newer retained
   release is a normal update. (b) Recovery, `status` and `doctor` report a leftover `.kordrun-install-<uuid>` or
   `.kordrun-retired-<uuid>` folder in the config home as a `leftover-staging` / `leftover-retired` warning; never
   delete it.
3. **Service outcomes.** `service start` returns outcome `started` and `service stop` returns `stopped` (add them to
   the outcome list), with `changed` reflecting what actually changed.

Rules: no machine-wide process kills (never `taskkill /IM`, never kill a process you did not start); no real
services or real default locations. Do not edit tests; tell the coordinator which test expectations change
(the test writer owns them). Run `node --test tests/kordrun-recovery.test.mjs tests/kordrun-cli.test.mjs
tests/collector-upgrade.test.mjs` once after your changes (single run, sequential) and report the counts.
