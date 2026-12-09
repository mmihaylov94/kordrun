# D022 result (W-docs, APPLY, completed)

Exact final report returned by the docs worker, copied from its completion notification. Reported usage: 30 tool uses
in this run, 91004 ms, 172408 subagent tokens (cumulative).

Coordinator verification of its unconfirmed code names (grep): `device.expansion-unverifiable` and
`device.scope-needs-case` exist in `tools/workflow/device-scope.mjs:211,181`; `device-unknown-status` is reported by
Implementer A (agents/019-impl-a-repair1-result.md) and tested (agents/021-tests-repair1-result.md).

---

Applied. I ran no tests, so the AC-21 check and the other tests that read these files are unrun.

**Files changed**
- `docs/USER_WORKFLOWS.md`: new `## Diagnostics and recovery` section, placed before `## Audit and telemetry`. It contains every D022 update, and the progress table says "Nothing observed for the stall threshold…".
- `README.md`, `AGENTS.md`, `CLAUDE.md`: the same status sentence, with README's slightly longer. All three say verification reuse, device evidence and progress detection are fixture-tested with no live acceptance. I read `CLAUDE.md` before editing it.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: unnumbered delivery note before `## Current implementation references`.
- `docs/WORKFLOW_CONFIG_CONTRACT.md`:
  - Edited the section 8 versioning bullet to say versions 1 and 2 are supported.
  - Added `## 16. Schema version 2…` after section 15.
  - Left section 3 unchanged and added no v2 table rows or `## 3.`/`## 4.` headings. This is meant to keep AC-21 in `tests/config-contract.test.mjs` passing.
- `docs/CONFIG_LOADER.md`:
  - Added the v2 schema file and the supported versions, `(supported: 1, 2)`.
  - Added the eight v2 codes and the effective v2 fields.
  - Added the `--prior`/`--context` options and the `progress` consumer.
- `docs/workflow-config/VALIDATION_CASES.md`: R-03a-c now uses `3` and says the supported set is (1, 2). I added `## 19` with fixture-tested v2 coverage rows citing the test files.

**Wording check against `progress.mjs`:** My earlier "wait far past its expected time" wording was imprecise. `wait-exceeded` (`progress.mjs` lines 252-254) needs elapsed beyond the stall multiple times the expected time, and also nothing observed for the stall threshold. Otherwise the result stays `long-running` with `wait-past-expected`. The user guide now says this.

**Not confirmed**
- The `device.expansion-unverifiable`, `device.scope-needs-case` and `device-unknown-status` codes, and "completed runs with invalid results count toward retries", come from the D022 prompt. I did not look for them in `device-scope.mjs` or `ci-readiness.mjs`, so the exact code names are unchecked. The same goes for the `environment_issue` restriction and `reads_neutral_paths` through coverage.
- The claim that a version 1 prior is usable only through a review, and the list of reasons a review can override, still come from the plan and the comment at `verification.mjs:669`. I did not re-read the enforcing code.
- I did not check what the `usage-limit` JSON example in the guide looks like to `runtime record`, beyond the shape rules in `task-record.mjs`.

I did not touch `plugin/` or `docs/WORKFLOW_AUDIT_RECORDS.md`. The prior item 3 test-risk notes still apply to the other worker's files.
