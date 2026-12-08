<!-- Coordinator note: Report from W-reviewer for D039 (gate pending S4 checks), as returned. -->

**D039 / S4 targeted review (a20d5ff against 0d6df93, decision 010, harness changes under decision 009)**

**Verdict:** No blocker or major finding, and none of the findings below would make delivery wrong. Delivery still depends on the S4 `npm run check` results, the acceptance re-run in both modes, and the hosted MA5 duration. The gate stays open until I have the S4 check results. I had no shell, so I reviewed the current files at the changed lines rather than the literal `git diff`.

## 1. `pluginStoreDir` against decision 010

- **The collector path is unchanged.** With a collector, `pluginStoreDir` returns the recorded `state.collector.data_dir` (lifecycle.mjs:290-293). `initPreflight` keeps `plan.loc.dataDir` (621), and `check` without state but with a collector keeps `loc.dataDir` (1352).
- **Call sites.** Decision 010 is implemented at all six:
  - `recoveryPreflight` (500)
  - `initPreflight` (621)
  - `switchPreflight` (802)
  - `check` with state, where a resolution error is turned into a refusal (1320-1321)
  - `check --no-collector` without state (1356, inside the catch at 1357)
  - `doctor`, where the error is reported as a problem (1440-1441)
- **`remove` without a pending record does not call it**, so a plain plugin-only `remove` is not affected.
- **Your question: yes, a store problem can now block `remove` or `recover` of a plugin-only install.** `recoveryPreflight` runs whenever a pending record exists. For a plugin-only install it resolves the store from the environment at command time (lifecycle.mjs:159-172). So a resolution error (`audit-store-unresolved`), or a store layout the running CLI does not support (`incompatible-audit-layout`), makes `recover`, `remove`, and any `init`/`update`/`rollback` that recovers first exit 1.
  - The collector path reads the recorded directory, so changes to the environment cannot block it. Only the layout can.
  - It is safe (nothing changes, and the message names the variables) and matches decision 010 point 4. I'd accept it for delivery. But it is untested and undocumented, and for `remove`, which never touches the store, the check is not needed.

## Findings

### Minor

**M1. A store problem blocks recovery of a plugin-only pending record** (lifecycle.mjs:482-503, 290-293).
- **Scenario:** a plugin-only update is interrupted, leaving a pending record. Later the user sets `DAYFLOW_AUDIT_HOME` to a different store from `KORDRUN_AUDIT_HOME`, or the machine file becomes invalid. `kordrun recover` and `kordrun remove` then both exit 1 with `audit-store-unresolved` until the environment is fixed.
- **Suggested action:** list it as a known limit in the outcome report and the docs. Later, the store check could be skipped in `recoveryPreflight` for a pending `remove`.

**M2. Two test gaps in tests/kordrun-plugin-only.test.mjs.**
- `init --no-collector` is only tested when it succeeds (line 31). The refusal on an incompatible store, which decision 010 point 2 requires, is never asserted, and D035's manual check did not try it either.
- No test covers the pending-record path (`recoveryPreflight`) for `recover` or `remove`.

  Otherwise the file is strong:
  - Refusals pin reason, component and exit (`assertRefused`).
  - Every refusal asserts an unchanged snapshot and state text, no scheduler calls, and no home created.
  - Positive controls: no store gives exit 0, the base tarball passes on the same store, and the update without a store succeeds.
  - Both platform values are covered for the `check` and update tests.
  - `doctor` is pinned to exit 1 with the expected warning.
  - The store conflict, the invalid machine file and the collector path each have a test.
  - Nothing was weakened.

**M3. The docs overstate where `marker-not-file` applies.** USER_WORKFLOWS.md:252-255 and AGENT_AUDIT.md:152-154 say "every command that changes the installation refuses". In the code, the marker check runs in `recoveryPreflight`, `initPreflight`, `switchPreflight`, `recover` and both `check` branches. `remove` without a pending record does not check (it just deletes the folder), and neither do `service`, `project` or `telemetry`. The plugin-only paragraphs (USER_WORKFLOWS.md:257-263, AGENT_AUDIT.md:161-164) also leave out `recover` and `remove` with a pending record (M1).

**H1. The harness can pass on a fallback runtime** (scripts/acceptance/step7-tarball.mjs:378-391). If the installed plugin runtime fails, `runtimeCli` falls back to the package copy. The `runtime-start-bind` (AC-11) and `report` (AC-19) checks then pass, even though their descriptions say "the installed plugin runtime". The fallback appears only in the returned `runtime` field. This is probably older than this round, but it is the one place where a failure becomes a pass. AC-11 and AC-19 should count only when the evidence shows `runtime: installed plugin`, or the check should fail when the fallback was used.

### Nits

- **N1.** USER_WORKFLOWS.md:259 and AGENT_AUDIT.md:163 leave `DAYFLOW_AUDIT_HOME` out of the resolution order.
- **N2.** `check` on a plugin-only install accepts `--data-dir`, so it can check a different store from the one `update` will resolve. Likewise, `init --no-collector --data-dir X` checks a store that is not recorded and that the runtime will not use later. Both follow decision 010 points 1 and 5, but they can surprise a user.
- **N3.** The harness has two bounded waits that are visible and throw on timeout: the report count at :405 and T2 health after exit 5 at :582. They are not hidden retries, but they do not record how many attempts were needed.

## 3. Harness honesty (otherwise)

These parts are honest:
- `httpOnce` opens a fresh connection per request (`agent: false`, `Connection: close`), has a 5 s timeout and never retries (:43-57).
- `getHealth` turns an error into null, and every caller fails on null (:59-64).
- `check-t4` first asserts that `layout.json` exists, then requires the `incompatible-audit-layout` refusal and an unchanged version (:514-520, :662-668).
- The portable `report` call no longer passes `--data-dir` (:675).

Nothing else is turned into a pass.

## 4. D038 docs

The following are correct against the code:
- the first-install exit 6 (USER_WORKFLOWS.md:247-249, AGENT_AUDIT.md:150-152);
- "lies inside `releases/`" (USER_WORKFLOWS.md:196, AGENT_AUDIT.md:158);
- the plugin-only rule as far as it goes, including that nothing is checked under the trial guard when nothing is set.

The remaining issues are M3 and N1. No live result is claimed.

**Gate:** open, pending the S4 `npm run check` results on Windows and WSL.
