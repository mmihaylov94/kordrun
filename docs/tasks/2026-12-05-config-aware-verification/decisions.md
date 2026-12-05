# Decisions

## User decisions

- **U-1 (C1):** amend contract §7 so the PowerShell rendering preserves the native exit status
  (reset `$LASTEXITCODE`, run, `exit $LASTEXITCODE`, exit 1 when unset); VALIDATION_CASES §6/C-05
  golden strings change with it; real-shell probes must confirm on 5.1/7, otherwise fall back to the
  unamended form and document it. See [clarifications.md](clarifications.md).
- **U-2 (C2):** for a configured task, a configured remote whose URL does not resolve to
  `repository.slug` stops delivery (delivery-context problem, `ok: false`).

## Coordinator decisions

- **K-1:** plan revision 2 is finalized by reference (no planner resume): both answers select options
  the planner already specified (Q1-B, Q2-A); nothing else changed. See [plan.md](plan.md).

## Critique dispositions (D004, [agents/004-critic-resume-result.md](agents/004-critic-resume-result.md))

Coordinator dispositions, 2026-12-05. All material corrections go to the planner (D005) for revision 3.

| ID | Disposition | Reason / modification |
| --- | --- | --- |
| M1 | Accept | Runner calls `verify select` itself; prompts/results name IDs only; skill forbids echoing rendered lines; `verify check` leak scan covers home/temp dirs, any drive-letter case, MSYS `/c/…` and doubled backslashes. |
| M2 | Accept | Dynamic imports per command; hook-path import test. |
| M3 | Accept | Exit 3 for precondition failures (invalid/uncommitted/changed config, wrong branch, not adopted); structured stale state with changed sources; skills read the JSON `decision`. |
| M4 | Accept | Use the `$?`-capturing form; probes add `.ps1`, extensionless and missing a0; one rendered line per tool call. |
| M5 | Accept with modification | Under `GITHUB_ACTIONS`, expected shells missing = test failure, not skip. Rejected part: an early push of unverified probe tests (the commit gate requires local checks first). U-1 confirmation comes from the PR's hosted Linux/Windows logs before ready; if a probe fails, the fallback (unamended form + documented limit) is taken in a repair round. |
| M6 | Accept | Coordinator manual check through the actual PowerShell and Bash tools with a harmless fixture after rendering exists; evidence saved; deferral dropped. |
| M7 | Accept with modification | Bundle references the verification evidence; `ci-readiness` applies the `verify check` logic and stays pending/unverified unless current, passed and every applicable review-only rule reviewed. Manual acceptance: applicability must equal the verification decisions; status may progress to `satisfied` in the bundle only with an existing in-task `evidence_path`. |
| M8 | Accept | Exclusions valid only for observed skipped/neutral; otherwise invalid input (exit 2). |
| M9 | Accept | Fetch URL and all push URLs; github.com host; case-insensitive owner/name; optional `.git`; https, scp-ssh, ssh://. |
| M10 | Accept | Runtime lists earlier same-branch tasks' latest open items (tolerating records without `open_items`); bundle must settle each; unmentioned = pending. |
| M11 | Accept | Coordinator captures real read-only gh outputs from this repository (PR #6, `rules/branches/main`, `branches/main`) now, scrubbed, for fixtures; source `ci-readiness` runs against this task's PR as a non-deciding manual check. This task's own delivery uses the installed (older) CI skill. |
| m1 | Accept | Staleness first; validate IDs against the referenced resolution. |
| m2 | Accept | Platform difference reported, exit 1. |
| m3 | Accept | Reuse verified against manifests, not typed text. |
| m4 | Accept | `additional_checks` failures exit 1; order rules → extra_verification → additional; conditional `docs[]` decisions recorded (request asks for relevant documentation); `when: "always"` auto-applies. |
| m5 | Accept with modification | `verify check` prints the evidence sha256 and the runner result quotes it. The ready-record content is already protocol (AUDIT.md); no new mechanism. |
| m6 | Accept | Inventory carries workflow `name`; completeness checked against `git ls-tree <head> .github/workflows/`. |
| m7 | Accept | EXPECTED → pending; ruleset rule-type allowlist; protected-without-readable-checks = unreadable; duplicates must all succeed. |
| m8 | Accept | Catch and report as a problem. |
| m9 | Accept | Document: commit the config change first (or start from a commit containing it); verification then runs on committed config. |
| m10 | Accept | Document; untracked outputs show as content delta. |
| m11 | Accept | Keep `ready_for_review` rule and 15-minute bound; unconfigured tasks may use `ci-readiness` (declared/manual empty); note Bash-tool `cd` persistence; add leading-`/` Git Bash probe argument. |
- **K-2:** the §7/C-05 amendment (U-1) ships in the same delivery instead of a later commit: local
  Windows PowerShell 5.1 and Git Bash probes run before commit, the hosted Linux/Windows probes
  (5.1, 7, Git Bash, bash) confirm on the draft PR head before ready, and a failing probe triggers
  the fallback in a repair round. This keeps the PR draft until confirmed and avoids a commit made only
  to add the amendment.
- **K-3:** dispatch implementer A, implementer B and the test writer in parallel (3 active agents)
  on the settled R3.4 interfaces; the test writer may run only its own new test files, and only
  once the module it targets exists; no shared suite runs until writers join.
- **K-4:** the existing `tests/plugin.test.mjs` runtime-file list (CRLF identity test) must gain the
  four new modules, as reported by D009. Ownership of that single list change goes to the test
  writer (W-tests) in its next assignment; implementers still do not edit tests.

## Implementation review dispositions (D014, [agents/014-reviewer-resume-result.md](agents/014-reviewer-resume-result.md))

Coordinator dispositions, 2026-12-06. Repair round 1 (of at most two).

| ID | Disposition | Owner | Reason / modification |
| --- | --- | --- | --- |
| M-1 | Accept with modification | A, tests | Do not change resume or the startup slice's decision that a platform difference is reported, not recorded (contract §15 A-05 interpretation). Instead `verify select` computes `argv_sha256` and the selection from the live, validated config for the current platform when the referenced record's sources equal the current sources; evidence records the current platform; `verify check` reports `platform-differs` only when the evidence platform differs from the current platform. Test: a resolution recorded on the other platform yields current evidence on this one. |
| M-2 | Accept | A (verification decode, test skill), B (ci-readiness decode and `gh : ` stderr prefix, ci skill), tests | Decode UTF-16LE/BE by BOM and strip a UTF-8 BOM for every JSON/text input both modules read; accept the PowerShell 5.1 `gh : ` stderr wrapper; skills say to capture gh outputs and manifests through the Bash tool (or PowerShell 7). Fixture tests with UTF-16LE and BOM files. Small helper duplicated per module (B never imports A). |
| m-1 | Accept | A, tests | Verdict `review-only` when no command and no additional check ran; exit 0 only if current and every applicable review-only rule is reviewed; skills state it is not "verification passed". |
| m-2 | Accept | A, tests | Home/temp matching only at path boundaries. |
| m-3 | Accept | A, tests | Unparseable earlier `task.json` returned as `{task, unreadable: true}` so it must be settled. |
| m-4 | Accept | B, tests | `pr.state` not `OPEN` → blocked `pr-not-open`. |
| m-5 | Accept | tests | Hook-isolation test fails under `GITHUB_ACTIONS` when `module.registerHooks` is missing. |
| m-6 | Accept | A, tests | Diagnostics report error codes, not absolute-path messages. |
| m-7 | Accept | A, tests | Result sequence must equal selection order. |
| m-8 | Reject | — | Contract §15 "Branch refusal" decides that `protected_branches` compare exactly; changing it needs a contract change not requested here. |
| m-9 | Accept | A | Move the design statement out of `UNMIGRATED` (keep it as a summary note or drop it). |
| m-10 | Accept | B | Restore the carry-forward sentence for unresolved PR review blockers in the CI skill. |
- **K-5:** accept D016's addition: a missing or non-string `pr_view.state` is `unverified`
  (`pr-state-unknown`), not `blocked`; it fails closed without asserting the PR is closed. The test
  writer was told (message appended to the D017 assignment) that the real `pr-view-6.json` sample is
  MERGED, so success fixtures need `state: "OPEN"`.
- **K-6:** resolve the D017 inconsistency in favour of m-1: `ci-readiness` accepts verification
  evidence that is `current` with verdict `review-only` and no pending review-only rule (the verdict
  is reported as review-only, never as "passed"); `review-only` with pending review-only rules is
  `pending`; `failed`/`incomplete`/stale stay `unverified`. Owner: implementer B (D018), still within
  repair round 1. The test writer's AC11 test stays as written.

## Re-review dispositions (D020, [agents/020-reviewer-rereview-result.md](agents/020-reviewer-rereview-result.md))

Coordinator dispositions, 2026-12-06. Repair round 2 (the last allowed), started only after the
running full check (evidence/007) finished, so no file changes during that run.

| ID | Disposition | Owner | Note |
| --- | --- | --- | --- |
| R-1 | Accept | coordinator (reviewed prose) | Drop "Commands, verification and CI settings," from AGENTS.md's not-migrated sentence. |
| r-1 | Accept | A | Test skill: passed, or review-only with every applicable review-only rule reviewed, clears the local gate. |
| r-2 | Accept | A, tests | Reuse requires the same platform (`evidence.reuse-mismatch`, `/reuse/platform`). |
| r-3 | Accept | A, tests | Leak scan: a preceding `/` no longer suppresses a match (catches `file:///home/…`, `file:///tmp/…`). |
| r-4 | Accept | coordinator (reviewed prose) | VALIDATION_CASES §18: G-03 covered; add V-06, T-09, C-11 (selection), C-12 (selection). |
| r-5 | Accept | A | Fix the stale `listBranchTasks` comment. |
| r-6 | Accept | coordinator (reviewed prose) | CI skill: Bash `$?`; PowerShell 7 `$LASTEXITCODE`. |
| Risk | Noted | coordinator | Watch hosted Windows duration against the 15-minute limit before ready. |

### K-7. Test runtime reduction joins repair round 2

Coordinator decision, 2026-12-06. The round-1 full check took 16m25s locally (evidence/008), over
the hosted Windows job's 15-minute limit. Changing the workflow timeout would be a CI-rule change,
which is out of scope, so the slow new tests are made faster instead, without weakening any assertion
or dropping any case ID. Decision tables move to the exported pure functions (`evaluateReadiness`,
`normalize`, `checkEvidence`, `computeSelection` and others) in-process. A small set of end-to-end CLI
cases is kept per command, per exit code and for the installed artifact. Owner: test writer, inside
repair round 2.

## Re-review dispositions (D023, [agents/023-reviewer-rereview2-result.md](agents/023-reviewer-rereview2-result.md))

Coordinator dispositions, 2026-12-06. No blocker or major. Round 2 was the last repair round, so the
three minors are accepted as known limitations and listed in the outcome report:

| ID | Disposition | Note |
| --- | --- | --- |
| L-1 | Limitation | The test fixture's configuration cache does not see direct file edits; future tests that write config, task.json or records directly must call `invalidate(p)`. |
| L-2 | Limitation | In-process decision tables bypass `plugin-runtime.mjs` `consumer()` wiring; only the retained CLI cases exercise it. |
| L-3 | Limitation | `delivery-context` exit 3 through the CLI is asserted as non-zero only; the shared exit-3 mapping is asserted exactly through `verify` and `ci-readiness`. |

### K-8. Hosted CI failures on the first delivery head

Coordinator decision, 2026-12-06. The hosted checks on `e7826cc` failed on environment-dependent
cases that local Windows could not exercise ([evidence/012-ci-run-1.md](evidence/012-ci-run-1.md)).
This is the commit skill's step 6 route ("failures return through focused fix/test/review/docs and a
new commit"). It is not a third review repair round, and no reviewer finding is reopened. The original
owners fix it:
- implementer A: `leakNeedles` adds the backslash and doubled-backslash spellings for POSIX bases,
  case-sensitive (fails closed);
- test writer: the AC14 call passes `shell: SHELL`; the AC5 test scans the process temp directory
  under the default environment and the fixture's temp directory under the override.

The same reviewer gets a targeted check. Verification: a Linux run in WSL plus the local full check
on the new snapshot, then hosted checks on the new head. Outcome 002 appends the correction.
Hosted probes confirm U-1 on pwsh (Linux, Windows), powershell.exe, git-bash and bash.
