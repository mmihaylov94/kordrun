All of the assigned test files are written and pass against the integrated code from implementers A and B. These are fixture tests only: no live Claude session, service, credentials or network. I did not run `npm run check` or the whole suite.

**Files changed (all assigned; nothing else edited)**
- `tests/dispatch-profile.test.mjs` (new, 38 tests).
- `tests/profile-record.test.mjs` (new, 24 tests).
- `tests/profile-report.test.mjs` (new, 19 tests).
- `tests/config-runtime.test.mjs`: RT-24 and RT-25 rewritten for the per-role summary, plus one new relocated-artifact test.
- `tests/plugin.test.mjs`: `dispatch-profile.mjs` added to the artifact list and to the fixed CRLF runtime list.
- `tests/verification.test.mjs`: `'dispatch-profile.mjs': []` added to the static guard, and `dispatch-profile` added to the artifact-contents test (AC14). The hook-isolation test is untouched.
- `package.json`: the three new files added to the `test` script only.

**Scoped runs (all green)**

| Command | Result |
|---|---|
| `node --test tests/dispatch-profile.test.mjs` | 38 pass. An earlier run had 3 failures, all in my tests (see below). |
| `node --test tests/profile-record.test.mjs` | 24 pass |
| `node --test tests/profile-report.test.mjs` | 19 pass |
| `node --test --test-name-pattern="RT-24\|RT-25\|RT-20" tests/config-runtime.test.mjs` | 7 pass |
| `node --test tests/plugin.test.mjs` | 13 pass |
| `node --test tests/verification.test.mjs` (whole file, includes hook isolation) | 39 pass |

The 3 early failures were my mistakes about the interface. `config_record` is the record sequence number, not the resolution ordinal. The `maxTurns` reason text says "maxTurns", not "max_turns". I fixed the tests; no implementation bug was found.

I did not run `tools/workflow/workflow.test.mjs`, `agent-audit.test.mjs`, `outcome-record.test.mjs`, or the rest of `config-runtime.test.mjs`.

**Coverage by acceptance criterion**
- **AC1–2, 18:**
  - dispatch-profile JSON shape and roles with different settings (planner `sonnet/low`, implementer `haiku/max`, code-reviewer default).
  - Always-send aliases and effort, even when equal to or different from the installed value.
  - The dispatch-profile CLI plus the D-14 equality test (see AC25).
- **AC3–4:**
  - Blocked cases: undeclared full model ID, undeclared `inherit`, installed cap higher, installed cap missing, non-integer or `030`.
  - Allowed cases: exact full model ID, declared `inherit`, equal cap, lower cap with warning (installed cap 25 in effect).
  - Evaluator units cover the case-sensitive `Opus`, null and undefined caps, and purity.
- **AC5, 22, 23:**
  - Fresh, resume, and resume-after-resume (`in_effect_from` stays `D001`).
  - Replacement for a changed alias, effort, installed cap, or definition-supplied model.
  - An unrelated configuration change keeps the resume. Blocked takes precedence over resume.
  - Both legacy-anchor reasons: before adoption, and legacy record.
  - Unconfigured reuse: no runtime ID, reconstructed session, different session, follow-up without runtime ID.
- **AC6:** `config-changed-unresolved` gives exit 3, `unconfigured` gives `configured:false` with empty parameters, and usage errors give exit 2.
- **AC7, 20:** recorder rejections:
  - A blocked role, a stale `config_record`, a mismatched or malformed fragment, and a mode mismatch.
  - `profile` together with `profile_evidence`, evidence on unconfigured tasks or non-kordrun roles, and missing evidence.
  - Missing `installedProfiles`, through the library and the direct `task-record.mjs` CLI.
  - A replacement made for another reason is accepted with the fresh fragment; a rejected record leaves the task directory byte-identical.
- **AC8, 11, 21:**
  - Legacy `profile` dispatch after a config-resolution record still renders, reports and verifies.
  - A dispatch keeps its original `config_record` after a later resolution.
  - Tampered stored `config_record` or resume anchor is reported on replay.
  - Ledger and status strings, including the unconfigured table and caveat unchanged.
- **AC9:** the `requested` and `in_effect` shapes and the stored fragment, including `requested:null` on a resume.
- **AC10:** the per-role summary and `blocked_roles` in RT-24 and RT-25, on start and resume. Start does not fail when a role is blocked.
- **AC12, 13:**
  - Report section absent for unconfigured and legacy-only exports, with the keys, CSV columns and `aggregate` output pinned against pre-task hashes.
  - Report section present with `profile_evidence`, including follow-up filtering for closed and open rounds.
  - Degrade-with-note when records fail verification; follow-up export still throws.
  - Regeneration on each export rather than merging a stored snapshot; `aggregateSaved` and `exportSaved` ignore `dispatches`.
  - Comparisons: sent versus prescribed, definition-supplied model with null `requested_model`, exact full ID, `inherit` not comparable, and "not observed" for missing telemetry.
  - A resume shares its worker row, the stop-hook effort stays separate, and requests are labelled "not proof of cap enforcement".
- **AC15, 18:** the new RT-20 test in `config-runtime.test.mjs` runs `hook`, `dispatch-profile` and `record` from a relocated artifact in an unrelated repository, with the artifact's own `agents/planner.md` edited. The unedited checkout runtime is not blocked.
- **AC24:** the three `env.*` warnings, names only, with the value never echoed. They are absent from `profile_evidence`. Recording works in either environment.
- **AC25 (D-14):** a test checks that `config-defaults.v1.json` `values.agents.profiles` equals the `plugin/agents` frontmatter for all seven roles. The m6 docs wording is not tested, since docs are not mine.

**Fixture changes needed, in files I don't own**
- The harness is copied between `tests/dispatch-profile.test.mjs` and `tests/profile-record.test.mjs`:
  - The shared relocated-artifact build and `agents/<role>.md` frontmatter editing.
  - The `dp`/`record`/`dispatch`/`finish` helpers.
  - `writeLegacyDispatch`, a test helper that writes immutable legacy records straight to disk. It is also copied into `profile-report.test.mjs`.
- Moving these into `tests/runtime-fixtures.mjs` would remove the copies. This is optional.

**Uncertainty and limits**
- `PINNED` and `PINNED_COLUMNS` in `tests/profile-report.test.mjs` are hashes I computed from the pre-task `audit-report.mjs` (via `git show HEAD`) and from the current code. They were identical.
- The report tests rely on B's `dispatches[]` field names (for example `to_send`, `comparisons.*`, `observed.*`). A rename would show up as test failures there.
- The 38-test `dispatch-profile.test.mjs` takes about 4.5 minutes, because each CLI test builds its own project.
