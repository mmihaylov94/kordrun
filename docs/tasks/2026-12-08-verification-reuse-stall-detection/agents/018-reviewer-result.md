# D018 result (W-reviewer, completed)

Exact final report returned by the resumed reviewer, copied from its completion notification. Reported usage: 67
tool uses cumulative, 578931 ms, 279781 subagent tokens.

---

I have no blocker yet, but the gate can't close. The `npm run check` result hasn't reached me, and M1 below is a real stale-evidence bug. I recommend fixing M1 and getting a coordinator decision on M2 before delivery; the minors can be fixed or documented.

**How I reviewed:** I had no shell, so I couldn't run `git diff` or any tests. I worked out the changed files from the implementer and test reports and the S1 manifest (`evidence/001-content-manifest.json`), and compared against the main checkout, which differs from base 1b76cfc only by a CI-evidence commit. I read the new modules in full and the modified areas I list below.

## Major

**M1. `reads_neutral_paths` can be bypassed through coverage, so stale evidence passes.**
- **Evidence:**
  - `tools/workflow/verification-route.mjs:181` and `:250`: the neutral-file check only looks at the reused command's own `reads_neutral_paths` flag.
  - `:275-282`: a covered command gets `covered-by-reused` from its coverer without any check of its own.
- **Scenario:** `check` covers `validate`, and `validate` has `reads_neutral_paths: true`. Someone edits only `docs/*.md`.
  - `check` is reused (`neutral-delta`) and `validate` is `covered-by-reused`.
  - The verdict is `passed`, the exit code is 0 and CI readiness says ready, but the validator never saw the new docs.
  - This is the AC7 case reached through coverage. AC7's test (`tests/verification-route.test.mjs:357`) only covers an uncovered `validate`.
- **Fix:** in `computeRoute`, treat the coverer as reading neutral paths if it, or any selected command it covers, has the flag. Alternatively, a covered command with the flag should not become `covered-by-reused` when the change list is non-empty. Add a test.

**M2. The device "expansion required" check has no baseline without `--prior` (a plan gap).**
- **Evidence:** `tools/workflow/verification.mjs:727` passes no prior change list when `evidence.prior` is null. The rule in `tools/workflow/device-scope.mjs:180` and `:202` then has nothing to compare.
- **Scenario:** a follow-up changes `apps/mobile/shared/Core.kt`, which the project declares shared. The runner selects without `--prior`, so every command runs, and records a `targeted` scope with one reproduction case.
  - Device status is `passed` and CI readiness says ready.
  - The same change selected with `--prior` is refused with `device.expansion-required`.
  - So the rule can be skipped just by leaving out `--prior`.
- **Fix (needs a coordinator decision):** when the scope is `none` or `targeted`, shared paths are declared and there is no baseline, either refuse with a new code such as `device.expansion-unverifiable`, or require a baseline (the task's base manifest, or the latest task evidence with a device section). At minimum, warn in the check output and docs.

## Minor

1. **Device acceptance can pass with nothing run** (`device-scope.mjs:239-242`). An `expanded` or `full` scope with `cases: []` gives status `passed`, and it also satisfies `device.expansion-required`. This follows the plan literally, so it is a plan gap. Fix: require at least one case for `expanded`/`full`, or make an empty case list `incomplete`.
2. **`blocked-environment` disagrees with Implementer A's deviation 5.**
   - Retries are counted with `affectedRun`, which includes completed runs that have invalid results (`device-scope.mjs:29`, `:225`). The blocked flag uses only the run status (`:231`).
   - Scenario: limit 2, with R001–R003 each completed but every acceptance result invalid. The status is `incomplete` (CI says pending), not `blocked-environment`. A further retry R004 then makes the evidence invalid (exit 2) instead.
   - Fix: use `affectedRun` at `:231`.
3. **The retry limit is per chain** (`device-scope.mjs:122-139`, `:223-232`). Recording a new run with `retry_of: null` starts a fresh budget. `retry_of` is runner-reported, so this can't be fully enforced. Consider counting environment-affected runs per case, or at least document it.
4. **`--now` mixes times** (`plugin-runtime.mjs:694-696`). Observations after `--now` are filtered out (`progress.mjs:293`), but pending work comes from all records (`context.pending`, not `context.pending_at(now)`). A `--now` before a later outcome record reports `idle` for a time when work was pending. This only affects the diagnostic and test path.
5. **The resume-under-lock test can't fail** (`tests/progress-runtime.test.mjs:219-225`). Its assertions only run `if (locked.status === 0)` and `if (lockedOutput.progress)`. Resume of an unconfigured task takes no lock (`plugin-runtime.mjs:421-425`), so the outcome is deterministic. Assert exit 0, a `progress` member, and `recorded: false` with reason `task-locked` unconditionally.
6. **Prior depth counts every prior hop** (Implementer A deviation 2; `verification.mjs:700`, `:1018`). After about 10 chained verify rounds, select refuses the prior with `prior.invalid` and `evidence.reuse-depth`, which reads like a defect. The deviation is acceptable, but the docs need to explain it and the remedy.
7. **The C9 gate lists the bad values instead of the good ones** (`ci-readiness.mjs:566-569`). It handles three known problem values. Decision C9 says anything other than `not-applicable` or `passed` is not ready. The result is the same today, but a new or null status would pass silently. Fix: block on any present status outside those two.

## Nits

- `device-scope.mjs:27` builds the field name with `'fr' + 'om'` to dodge the AT-12 import regex (`tests/verification.test.mjs:972`), which treats any `from` followed by a quote as an import. Implementer B also reworded strings to dodge it. Fix the regex rather than bending production code.
- The never-neutral list exists twice, in `config-loader.mjs:50-52` and `verification-route.mjs:12-17`, with no test checking they match. Add one.
- A device result may be `failed` while also naming an environment issue (`device-scope.mjs:107`), and it counts as a device failure. Consider allowing an environment issue only on `invalid` and `precondition-unmet`, to keep the two kinds of failure distinct.
- Implementer B deviation 3 (the least alarming open wait wins, `progress.mjs:246-256`): an open dispatch's agent wait can hide an overdue command wait. Deviation 8: a partly overlapping usage-limit wait reclassifies the whole stall interval. Both are acceptable but should be documented.

## Deviations

I find every claimed deviation acceptable, with conditions:
- **Implementer A:** 1, 3, 4 and 6 as reported; 2 needs docs (Minor 6); 5 needs the blocked status made consistent (Minor 2).
- **Implementer B:** 1, 2, 4, 5, 6, 7, 9, 10 and 11 as reported; 3 and 8 should be documented (Nits).
- **Decisions:** C9 is implemented; C10 is correctly reflected in the classifier tests.

## Verified as correct

- **Version 1 compatibility:**
  - The version check and lazy v2 schema loading are in `config-loader.mjs:293-302` and `:495-499`.
  - The v2-only effective fields are in `:1477-1535`; no new loader export or import.
  - The v1 evidence shape check is identical to main (`verification.mjs:325-350` against main `:270-342`), and the v1 decisions message is unchanged.
  - v2 evidence on a v1 resolution is refused (`:607-609`), and `--prior`/`--context` on a v1 config gives `usage.v2-only` (`:944-946`).
- **Coverage:** only explicit `covers`, transitive. Extra arguments on either side block it, it works across exclusive groups, and the first uncovered command in selection order wins. If the covering command fails, the verdict is `failed`.
- **Reuse:**
  - All six automatic-reuse conditions are checked (`verification-route.mjs:164-183`).
  - Each command is compared against the manifest where it actually ran.
  - The prior's hash is checked, and the `ran_in` hash is part of the recomputed route, so edits to earlier files are detected.
  - `reused_results` must deep-equal the original results, result sequence numbers count run entries only, and evidence from another task is refused.
  - Never-neutral paths and mode, type or link changes are never neutral.
- **Device:** runs must match this snapshot's fingerprint. Environment-affected runs and invalid results are excluded from case outcomes. `intermittent` never counts as passed, and all five statuses are reachable.
- **Progress classification:**
  - The precedence order matches §5.2.
  - A CI wait never becomes a stall, and a user wait or a usage-limit wait before its reset never does.
  - The collector status is only reported back; collector events count only as activity, and adding them never makes the result more alarming (checked by reading the code).
  - The runtime's own `progress-state` records are not counted as activity.
  - The measures are integer arithmetic, and the recorder enforces that their parts add up to `elapsed_ms`.
- **Privacy:** `progress-state` has an exact key list (`task-record.mjs:151-193`); collector observations carry no session ID.
- **Locking and display:** the live view takes no lock. `--record` and resume write under `withTaskLock`; a held lock gives exit 3 for `--record` and a non-fatal note on resume. `status.md` and the report show only recorded state.
- **Process control:** no kill or signal API in any new module.
- **Hook-path isolation:** `progress.mjs` is imported only dynamically, and the RT-20 and AT-12 tests forbid the new modules on the hook path.
- **Packaging and tests:** the package lists are updated (`scripts/plugin-package.mjs:12-16`), and all six new test files are in `scripts.test`. The progress runtime tests can't reach the real user store, because `userStoreDir` returns null under the test guard (`agent-audit.mjs:375-378`).

## Not checked

- The actual diff, and running any test.
- `tests/config-runtime.test.mjs`, the `plugin.test`/`plugin-install` edits, and the content of the C9 test block.
- Behaviour on Linux.
- The `npm run check` result, which I need before the gate can close.
