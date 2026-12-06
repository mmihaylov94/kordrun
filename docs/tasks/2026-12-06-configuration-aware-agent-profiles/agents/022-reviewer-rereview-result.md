## Re-review of round-1 repairs (W-reviewer, snapshot 18fe4c3d…, read-only)

**Verdict:** All eight original findings are closed: seven fixed and one withdrawn (m2, my mistake). I found six new minor issues and no blocker or major. The gate stays open until the coordinator gives me the full-check result for this snapshot. I did not run any checks.

The pre-repair check you gave me was `npm run check` exit 0: 1054 tests, 1035 pass, 0 fail, 19 skipped. I accept that as the result for snapshot b72401cb.

### Original findings

| # | Status | Evidence |
|---|---|---|
| M1 docs (AC16) | **Resolved** | The coordinator-applied docs now describe the delivered behaviour. I checked the claims below. |
| M2 env-dependent test | **Resolved** | `tests/runtime-fixtures.mjs:64-66` removes the three `CLAUDE_CODE_*` variables. The env-warning test still injects them itself. |
| m1 AT-12 process guard | **Resolved** (one gap left, see N4) | `codeOnly` is added at `tests/verification.test.mjs:909-922` with its own test at :924-929. The guard is applied to `dispatch-profile.mjs` at :947-948. |
| m2 recorder vs. unresolved config change | **Withdrawn (my finding was wrong)** | D-18 is confirmed. `record` runs `taskContext`, and `plugin-runtime.mjs:385` throws "configuration changed since the last resolution; run runtime resume … first" for configured tasks. |
| m3 generated reason | **Resolved** (one doc gap left, see N2) | `task-record.mjs:486-489` requires the generated reason verbatim for `replacement-required`. Tests at `tests/profile-record.test.mjs:452-478` cover both the rejection and free text when the decision was `resume`. |
| m4 preserved snapshot | **Resolved** | `plugin/docs/AUDIT.md:301-302`. |
| m5 error precedence | **Resolved** | `task-record.mjs:467-469` steps aside. This is safe because the `stateFor` replay always throws in each of those cases (:288 duplicate ID; :290 new on an existing worker or an active worker; :291 role change). Test at `profile-record.test.mjs:480-491`. |
| m6 YAML quoting | **Resolved** (accepted as fail-closed) | Documented at `docs/WORKFLOW_CONFIG_CONTRACT.md:357`. |

### New issues (all minor)

- **N1. The protocol still says "one sample" for the turn limit.**
  - `plugin/docs/WORKFLOW.md:157` reads "Turn limit (observed in one sample)".
  - `docs/USER_WORKFLOWS.md:142` and `WORKFLOW_CONFIG_CONTRACT.md:358` say "two live samples". The evidence supports two: O1 in `evidence/001-live-runtime-probes.md` and the second sample in `evidence/002-live-turn-cap-addendum.md`.
  - The shipped protocol also leaves out the automatic-continuation observation (O6).
  - Fix: align WORKFLOW.md:157 with the other two documents.
- **N2. AUDIT.md lists too few cases where the reason must be verbatim.**
  - `plugin/docs/AUDIT.md:62` gives the cases as "(a profile change or a legacy anchor)".
  - The recorder also requires the verbatim reason for refused reuse in configured tasks: unknown runtime ID and a different parent session (`dispatch-profile.mjs:16-17,140`, enforced at `task-record.mjs:487`). `WORKFLOW.md:135` says "including", so it is fine.
  - Fix: add "or refused reuse (unknown runtime ID, another parent session)".
- **N3. FOLLOW_UP.md asks for a runtime ID that does not exist yet.**
  - `plugin/docs/FOLLOW_UP.md:40` (older text) says "record replacement with reason, fresh runtime ID". Under record-before-call (D-09) the new runtime ID is not known when the record is written.
  - `AUDIT.md:53` correctly says "null until known".
  - Fix: "runtime ID null until the result supplies it".
- **N4. The `codeOnly` guard can still miss some `process` uses.**
  - Code inside `${…}` in a template literal is blanked, so `` `${process.env.X}` `` passes (:915-918).
  - `process['env']` and `globalThis.process` do not match `\bprocess\s*\.`.
  - A regex literal containing `//` or a quote can throw the scanner off.
  - The current file is clean. Fix: scan `${…}` contents as code, and test `\bprocess\b` on the result.
- **N5. The roadmap words the model-override claim differently.**
  - `docs/WORKFLOW_PLATFORM_ROADMAP.md:58` says the `model` override for kordrun agents is "not established".
  - The m2 wording used elsewhere is "documented, not live-observed": `CONTRACT.md:348`, `USER_WORKFLOWS.md:146-147`, `WORKFLOW.md:162`. Align the roadmap.
- **N6. One error-order case remains (cosmetic).** The missing-evidence check (`task-record.mjs:463-464`) runs before the D-21 step-aside (:468-469). A duplicate ID recorded without `profile_evidence` therefore reports the evidence error rather than "Duplicate dispatch ID". This is acceptable as is.

### Docs checked against code and evidence
- **Contract:**
  - The status line (:5) and table (:9) match the code.
  - §3 (:87): aliases and effort are sent; full ID, `inherit` and `max_turns` come only from the definition; blocking. Matches `dispatch-profile.mjs:52-87`.
  - §10 (:200-201): configured values come from `config_record`, requested values are runtime-computed and compared with hook-sent values in the report. Matches.
  - §13 (:343) is marked as superseded.
  - §15 (:346-360) matches the evaluator, the recorder (including D-19), the report gating and the env warnings. Turn-limit claims match evidence 001 and 002. The example-unchanged and D-14 claims are correct.
- **CONFIG_LOADER.md:**
  - :121-122 match the summary and the CLI (exit codes, no local imports).
  - :125 states fixtures only.
  - :142 has the m6 consequence and says no hook carries turn counts.
- **USER_WORKFLOWS.md:125-148** matches the code. It includes the m6 example, the cost of legacy-anchor replacements, the turn-limit claims (supported by O1, O2, O5, O6) and "fixture tests only".
- **README.md:6,12-13** and **roadmap :58**: accurate and marked fixture-only.
- **AGENTS.md and CLAUDE.md are consistent with each other.**
  - Both name dispatch-profile as a consumer for `kordrun:` dispatches, "fixture-tested only" (`AGENTS.md:16-17`, `CLAUDE.md:15-16`).
  - Both say the remaining consumers are unmigrated (`AGENTS.md:51-53`, `CLAUDE.md:16`).
  - `AGENTS.md:53` "no active kordrun.config.json" matches the AT-12 assertion.

### Not verified
- Parts of the changed docs outside the lines I searched or read, including README beyond lines 6-13.
- The 017, 018 and 019 result files themselves; I worked from the code and tests.
- The full-check result for snapshot 18fe4c3d.
