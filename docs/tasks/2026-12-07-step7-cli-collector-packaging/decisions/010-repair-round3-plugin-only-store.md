# Decision 010: repair round 3, audit store compatibility for plugin-only installations

The user authorized one bounded repair round beyond the protocol's two (clarifications/002-plugin-only-layout-gap.md,
answer "Extra repair round (Recommended)"). Its scope is only the gap in evidence/011-acceptance-attempt2.md, plus the
acceptance harness's `report` flag defect. Anything else found in this round is reported, not repaired.

## Settled behaviour (the interface both the implementer and the test writer work to)

1. **Which store is checked.** With a collector, nothing changes: the recorded or resolved collector data directory.
   Without a collector (`check --no-collector` or `init --no-collector` before an installation exists, or any command on
   an installation whose state has no collector), the store is the one the plugin runtime and `kordrun project` use:
   `--data-dir` where the command accepts it (`check`, `init`), otherwise the machine-local resolution
   (`resolveAuditDataDir`: `KORDRUN_AUDIT_HOME`, `DAYFLOW_AUDIT_HOME`, the machine-local file, then the default; under
   the test guard only the environment and an explicit machine file count, otherwise null).
2. **Commands.** `check`, `init` (plugin-only), `update` and `rollback` pass that directory to the compatibility check,
   so a candidate whose `audit_layouts` excludes the store's `layout.json` layout is refused with
   `incompatible-audit-layout` (component `compat`), exit 1, and nothing changes. `doctor` reports the same problem for
   the active release. No new flags: `update` and `rollback` do not accept `--data-dir`.
3. **No store or no resolution.** No `layout.json`, or no directory resolved (null under the guard), means no layout
   refusal, as today.
4. **Resolution errors.** A store resolution error (for example `ERR_KORDRUN_STORE_CONFLICT`, an invalid machine file)
   is the refusal `audit-store-unresolved` (component `compat`), exit 1, as on the collector path.
5. **Nothing else changes.** Plugin-only state is not given a recorded data directory; the store is resolved at command
   time, the same way the plugin runtime resolves it.

## Work

| Dispatch | Owner | Scope |
| --- | --- | --- |
| D035 | W-impl-collector (I2) | `tools/cli/**` (lifecycle.mjs and, if needed, compat.mjs). Scoped checks only. |
| D036 | W-tests | A new `tests/kordrun-plugin-only.test.mjs` covering points 1 to 4 with fixtures (Linux and Windows platform values), and the acceptance harness `report` fix in `scripts/acceptance/step7-tarball.mjs`. Runs its file after D035 joins. |
| Coordinator | | Adds the new test file to `npm test`; freezes S4; `npm run check` on Windows and WSL; rebuild and both acceptance modes. |
| W-reviewer | | Targeted review of the round 3 diff with the S4 check results. |
| Docs | | The plugin-only store rule goes into the post-acceptance documentation update. |
