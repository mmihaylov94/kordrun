Actual result of D015 (W-tests resume), as returned in the final completion notification (an interim
notification said the final run was still in flight). Harness entity `&lt;` restored to `<`.
Usage reported: 174 tool uses, 3153531 ms (cumulative).

---

All nine files are written. Only one test fails (OV-09); the full nine-file run had five failures, and the other four were test bugs that I fixed.

I didn't re-run all nine after the fixes. Instead I re-ran the fixed tests individually (LCAP-02, LC-04, RC-04, RC-11, and LCAP-12 with the opt-in checkout), and they now pass. The full run before the fixes was 118 tests: 94 pass, 5 fail, 19 skipped (the opt-in tests). A separate opt-in run against the Dayflow worktree `c:/Users/mmiha/Programming/dayflow-kordrun-config` passed, except LCAP-12 (fixed below) and E-08 (my wrong count, fixed below). The checkout's HEAD, status and refs were unchanged. I did not commit, and I edited no existing file.

## Files
All in `c:\Users\mmiha\Programming\kordrun\tests\`, none committed:
- `step5-fixtures.mjs` (shared helpers; imports nothing from `tools/workflow`)
- `legacy-cli.test.mjs`
- `validator-profiles.test.mjs`
- `override-runtime.test.mjs`
- `ci-inventory.test.mjs`
- `machine-local.test.mjs`
- `rename-compat.test.mjs`
- `legacy-capture.test.mjs`
- `dayflow-equality.test.mjs`
- `dayflow-live.test.mjs`

## Test names mapped to case IDs
- **`legacy-cli`:** LC-01/01b/02/02b (unconfigured output unchanged, including a before/after against commit `1a044c8`), LC-03 to LC-04b (configured hand-off), LC-05 (failures change nothing), LC-06 (no legacy entry points needed).
- **`validator-profiles`:** VP-01 to VP-10 (profile agreement, validator output and the `maxTurns` cap error, project profiles, prefix parameter, CLI cases).
- **`override-runtime`:**
  - OV-01 to OV-04: recording and the pinned output, quote checks, invalid input (exit 2), loader rejections (exit 1).
  - OV-05, OV-06, OV-07: T-02, T-05, T-07, T-09, L-01, L-02 and supersession.
  - OV-08, OV-09, OV-10: preconditions, evidence-hash change, `record --input` rejection.
  - OV-11, OV-12: C3 `blocked_roles` and the Minor 7 flow (override, dispatch-profile, resume in a new process).
  - OV-13 to OV-15: concurrency refusal on new events only.
  - OV-16 to OV-19: local-commit rules in delivery-context, the recorder and ci-readiness.
  - OV-20: skills mention overrides and the local-commit stop.
- **`ci-inventory`:** CI-01 to CI-16.
  - Dayflow-shaped and Kordrun-shaped fixtures are copied verbatim from the real workflow files.
  - Covers applicability, matrix expansion, undeterminable cases, `deriveInventory` on a real temporary git repo, and the decision exit-2 codes.
  - Also covers `bundle-inventory-replaced` and the unverified results.
- **`machine-local`:** ML-01 to ML-16, covering the precedence matrix, relative and `~` rejection, labels with `<redacted>`, old names still read, env conflict, guard OR, C2 defaults, split guard, A-03 runtime evidence and canaries.
- **`rename-compat`:** RC-01 to RC-14.
  - Project store rule, both-stores conflict and hook propagation, link refusal.
  - User store tiers and split guard.
  - Collector install refusals through an injected scheduler, and both service identities.
- **`legacy-capture`:** LCAP-01 to LCAP-10 (19b), plus opt-in parity LCAP-11 to LCAP-13 using Dayflow's own `agent-audit.mjs` and `audit-report.mjs`, copied into a temporary project.
- **`dayflow-equality`:** DE-01 to DE-04 (AT-03/V-07, offline) and DE-L1 to DE-L4 (opt-in).
- **`dayflow-live`:** E-00 to E-11, covering E-01..E-10 plus a read-only proof (opt-in).

## Current results (first full run, before the fixes)
- **Passing:** all of `ci-inventory`, `machine-local` and `validator-profiles`, and most of the other files.
- **Failed in the full run:** LCAP-02, LC-04, OV-09, RC-04, RC-11. Four were test bugs (below); OV-09 is the real finding.
- **Skipped:** 19 opt-in tests, because `KORDRUN_DAYFLOW_CHECKOUT` was unset.

## Fixed test bugs
- **LCAP-02:** I compared against raw `normalizeHook` output, but the stored event goes through `sanitizeEvent`, which adds `schema_version`. Fixed.
- **LC-04:** my fixture left an uncommitted first task before the second start. Fixed.
- **RC-04:** I tried `bind` on a legacy task, which the runtime refuses for an unrelated reason. Now uses a runtime task.
- **RC-11:** I demanded no machine value in the install message, but install echoes the `--data-dir` the user passed. Only values that came solely from the environment are now asserted absent.
- **Earlier:** two `machine-local.test.mjs` expectations, as the coordinator noted: ML-05 file-tier `claude_executable`, and ML-06 `default` is a source, not an applied override.
- **E-08:** `dayflow-live.test.mjs` demanded exactly 12 `docs[]` entries, but the checkout lists 15 under D-02. It now requires the 12 example entries plus any extras.
- **LCAP-12:** CSV and Markdown equality is dropped because this repo added columns. The aggregate and `report_id` equality stay, and a check that no older CSV column was removed or reordered.

## Real failure to expect until J1
- **OV-09** (`override-runtime.test.mjs`): `runtime resume` and `runtime override` on a task whose recorded override evidence file changed return exit 1 with plain text ("The instruction file of task override O001 … is missing or changed"). The pinned interface says exit 3, `kordrun-precondition`, code `override-evidence-changed`.
  - Likely cause: the record-verification error escapes before the `overridesFor` wrapper. This is a real bug in A's work, not a missing export.
  - Secondary assertions in the same test (dispatch-profile and delivery-context refuse non-zero with a message naming the override) are not yet reached.

## Interface ambiguities I resolved
- A default-tier value is a `resolution.sources` label only, never an applied override (the coordinator's F-10 note).
- `deriveInventory` takes a git function. It returned `scan`/`reason_code` fields I don't pin, so only statuses and the pinned codes are asserted.
- `ci-readiness` blocked output: I check that the code `local-commit` appears in `reasons` and that the note text appears in stdout.
- `delivery-context` in pull-request mode may exit 1 on the fixture remote, so I parse stdout regardless of exit status.
- Unconfigured `record` needs `--adopt-legacy` for handwritten views. This is existing behaviour, handled in OV-15.
- `/task/extra_verification` needs a project that declares commands, so those tests use `verificationProject`.
- Lowering `max_active_agents` below `max_implementers` is a loader cross-rule error, so the tests lower implementers first.

## For J1
- `package.json`'s `test` script (B/J1) lists test files explicitly, so the nine new files must be added there.
- The full run took about 12 minutes on this machine because every runtime case starts real subprocesses and git repos.
- `RC-04` failed once in the full run because `tools/workflow/start-task.mjs` had a transient syntax error mid-edit by A. It passed once that was fixed.
