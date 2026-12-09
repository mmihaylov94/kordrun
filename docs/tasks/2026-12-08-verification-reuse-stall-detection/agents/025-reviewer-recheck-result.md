# D025 result (W-reviewer, completed)

Exact final report returned by the reviewer, copied from its completion notification. Reported usage: 21 tool uses in
this run, 169078 ms, 320214 subagent tokens (cumulative).

---

The repair round closes all twelve of my original findings. Every one is fixed in code or documented as a limitation, and I saw no regressions in the repaired code. But the re-review found one new major problem: an evidence file with no device section (`device: null`) skips the shared-path rules entirely, which undoes the point of M2/C11. The gate stays open until that is decided and the S2 `npm run check` result is in.

## Verdict per original finding

| Finding | Verdict | Evidence |
|---|---|---|
| M1: neutral-file reads bypassed through coverage | Closed | `verification-route.mjs:228-231` and `:254`: a command now counts as reading neutral paths if it or any selected command it covers has the flag. D021 added three tests. Unselected covered commands don't count, which is fine because nothing requires them. |
| M2: no baseline without `--prior` | Closed (C11), but see N1 | `device-scope.mjs:183-212`: the baseline is the prior's change list or a reused case's change list; `device.expansion-unverifiable` fires only when `expansion-required` didn't. |
| Minor 1: device passes with nothing run | Closed | `device-scope.mjs:181`, new code `device.scope-needs-case`. |
| Minor 2: `blocked-environment` inconsistent | Closed | `device-scope.mjs:239` now uses the same environment-affected test as retry counting. |
| Minor 3: retry limit is per chain | Documented | `docs/USER_WORKFLOWS.md:720-721`. |
| Minor 4: `--now` mixed times | Closed | `plugin-runtime.mjs:690-706`: the live view uses only records at or before `--now`; recording still plans from all records and judges pending work at the recording time. |
| Minor 5: resume-under-lock test couldn't fail | Closed | `tests/progress-runtime.test.mjs:219-231`: assertions are unconditional and check that nothing is written under the lock. |
| Minor 6: prior depth counts every hop | Documented | `docs/USER_WORKFLOWS.md:659-661`. |
| Minor 7: C9 gate listed only bad values | Closed | `ci-readiness.mjs:566-571`: any other value, including a present `null`, now blocks with `device-unknown-status`. |
| Nit: `'fr' + 'om'` workaround | Closed | Plain `from` is back at `device-scope.mjs:63`, `:67`. The new import scanner (`tests/verification.test.mjs:976-1002`) is tested against both real imports and look-alike strings. |
| Nit: environment issue on a `failed` result | Closed | `device-scope.mjs:107-109`. |
| Nit: duplicate never-neutral lists | Closed per D021 item 10 | I didn't read that test myself. |
| Nit: B's deviations 3 and 8 | Documented | `docs/USER_WORKFLOWS.md:762-763` and `:773-774`. |

## New findings

**N1 (major): `device: null` skips both shared-path rules (expansion-required and the new C11 refusal).**
- **Evidence:**
  - `device-scope.mjs:173` returns `not-applicable` for a null section before the rules at `:207-212` run.
  - The `verify select` template writes `device: null` by default (`verification.mjs:1064`).
  - The test skill says to fill `device` only "when device acceptance applies" (`plugin/skills/test/SKILL.md:48-50`).
  - The user guide documents null as `not-applicable` (`docs/USER_WORKFLOWS.md:691`).
- **Scenario:** a Dayflow-shaped project declares shared paths, and a follow-up edits `apps/mobile/shared/Core.kt`.
  - With `--prior` and the template's `device: null`, `verify check` exits 0 with `device_status: not-applicable`, and CI readiness says ready.
  - The same evidence with scope `none` is refused with `device.expansion-required`.
  - In a first round with no prior, C11 refuses `none` but still accepts null. So the stricter path pushes runners towards null, which is never checked.
- **Fix (needs a coordinator decision):** when `device_acceptance.shared_paths` is declared, either treat a null section like scope `none` for both rules, or require a device section. Also decide how a first round with no device impact can record `none` without a baseline: a reviewer-backed `none`, or the task's base manifest as the baseline. Add a test.

**N2 (nit, docs): the device-rule list doesn't quite match the code.**
- `docs/USER_WORKFLOWS.md:711-712` lists the targeted requirement under `device.scope-needs-case`, but the code is `device.targeted-needs-case` (`device-scope.mjs:178-179`).
- `:709-710` says the rule applies when there is "no reused case". It should say "no reused case from inspectable version 2 evidence": a reviewed reuse whose source can't be inspected gives no baseline (`device-scope.mjs:190-194`).
- The list headed "Device rules a check can report" leaves out `none-with-cases`, `reuse-automatic-not-neutral`, `reuse-case-unknown`, `retry-unknown`, `retry-limit-exceeded` and `shape`. Either say "include" or list them all.

## Docs spot-check

`docs/USER_WORKFLOWS.md:605-780` matches the code on these points:
- the `verify select` and `progress` command shapes;
- the `usage.v2-only` and `prior.invalid` codes;
- the reuse conditions, including the M1 coverage rule;
- the never-neutral list;
- the forged-route diagnostic codes;
- the `device_status` values and the CI-readiness mapping;
- the progress exit codes 0/1/2/3;
- the eight-state table and the never-a-stall rule for user, CI and usage-limit waits;
- the statements that Kordrun stops no processes and that collector absence is never evidence.

It says "fixture-tested. No live Dayflow or Claude acceptance has been done" (`:607`), and I found no live claims in `AGENTS.md`, `CLAUDE.md` or `README.md`. The plugin docs and skills use the same command shapes. I did not read `docs/CONFIG_LOADER.md`, `docs/WORKFLOW_CONFIG_CONTRACT.md` or `docs/WORKFLOW_AUDIT_RECORDS.md` in detail.

## Regressions and the gate

- The repairs keep the earlier behaviour I checked:
  - the device checks still run in the same order;
  - the live view still takes no lock;
  - recording still chains to the last stored state.
- The only shared-helper change, `tests/verification-fixtures.mjs`, is additive (an optional `transformCheck`).
- The S1 failure (AC-13 in `tests/kordrun-recovery.test.mjs`: `kordrun status` exit 4, `cli-differs-from-active`, collector stopped) is in `tools/cli/lifecycle.mjs:1335-1336` and `:1457-1458`, which this task didn't change. But the task did change `scripts/plugin-package.mjs`, which feeds the release artifact, so reading the code can't rule out a regression. If AC-13 fails again on S2, it needs a rerun on the base commit or an investigation before the gate closes.
- I ran nothing and haven't seen the S2 full-run result.
