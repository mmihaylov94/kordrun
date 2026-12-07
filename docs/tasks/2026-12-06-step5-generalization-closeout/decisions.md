# Decisions

User decisions are in [clarifications.md](clarifications.md) (C1-C4). Entries below are coordinator
(agent) choices unless marked otherwise.

## D-01 No separate Dayflow task audit (coordinator)

The final plan's default proposed a linked Dayflow task record created by the candidate runtime on the
Dayflow PR branch. Rejected: the user's request says "one task audit" and "a single closeout for step 5".
The Dayflow PR links this Kordrun audit instead; its body states that the audit for the change lives here.
Dayflow AGENTS.md (task audit for workflow work) is satisfied by reference, and this deviation is
reported in the final outcome for the owner to accept or correct. The live configured startup and resume
in Dayflow run in a disposable worktree with an isolated audit home and are not committed.

## D-02 Coordinator defaults confirmed into the plan

- The legacy start-task CLI delegates to the runtime start in a configured repository (draft Q5(a)).
- Machine-local file per draft design (d); contract section 5 and validation cases section 7 are amended.
- Optional Dayflow device-test command is not added; DATA_MODEL.md and ARCHITECTURE.md are added to
  Dayflow docs[] (AGENTS.md:29 evidence), ROADMAP.md is required.

## D-03 Plan critique dispositions (critique: agents/006-critic-resume-result.md)

All dispositions are coordinator decisions; none changes a user answer (C1-C4).

| Finding | Disposition | Reason / required plan change |
|---|---|---|
| B1 live-run isolation | Accepted | Both `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` point to one temp dir, both `*_REQUIRE_OVERRIDES=1`. Coordinator verified (key names only) that user settings `env` carries `CLAUDE_CODE_ENABLE_TELEMETRY` and `OTEL_*` keys, so the C4 session must override telemetry off through a session-scoped settings file and verify the effect; exactly one `kordrun` plugin must be shown loaded. If isolation cannot be shown, the live Claude session is not run and is reported as a remaining gate. |
| B2 shared git dir | Accepted | Live CLI and Claude runs use a fresh standalone temp clone of the Dayflow PR commit with a failing `pre-push` hook, real GitHub URLs, explicit `--base <PR commit>`; deleted afterwards. No linked-task start (D-01). |
| M1 hook store discovery | Accepted | Planner settles one documented discovery rule with store-dir parameters on the agent-audit functions before dispatch. |
| M2 conflict swallowed by hook | Accepted | Coded store/env conflicts propagate in `captureHook`; nothing written; tested. |
| M3 split via file/KORDRUN env | Accepted | Refuse when the resolved user audit dir differs from the legacy resolution while the legacy store exists; collector mismatch check learns `KORDRUN_*`; tested. |
| M4 legacy capture parity | Accepted (partly documented) | Parity test against Dayflow's legacy hook; keep `configured_*` from `.claude/agents/<type>.md` (no forced null); `captureHook` must not throw for non-runtime tasks. Pre-bind capture loss: documented gap (same opt-in-by-bind rule Kordrun tasks already have; OTel token capture by the collector is unaffected), reported in the outcome, not a new question. |
| M5 candidate drift | Accepted | `plugin/**` and packaged tools frozen before J2; final head re-packed and compared per packaged file; Dayflow CLI flow re-run if any packaged file changed. |
| M6 local-only proof | Accepted | Live CLI flow includes a `local-commit` override with `git ls-remote` and `gh pr list --head` before/after, and skill text asserts the stop line. |
| M7 ownership gaps | Accepted | Planner assigns hooks.json, plugin manifest, package/pack tests, bug/test skills, shared test updates and loader edits; pins test-writer interfaces. |
| M8 report writes into history | Accepted | Historical-report checks run in a temporary clone only. |
| M9 matrix names | Accepted | Literal-list matrix expansion (no exclude/include-generated values from expressions, no fromJSON, no expressions in label values other than `${{ matrix.<key> }}` substitution) is derived; anything else stays an audited decision. |
| Minor 1 guard OR | Accepted | |
| Minor 2 amendments | Accepted | `KORDRUN_CLAUDE_EXECUTABLE` and A-03 amendments listed; `DAYFLOW_CLAUDE_BIN` mapped as legacy. |
| Minor 3 install refusal via injected exec | Accepted | |
| Minor 4 deviation statement | Accepted | Dayflow PR body and outcome state the AGENTS.md:33 deviation; empty Dayflow `docs/tasks` diff check kept. |
| Minor 5 override feedback | Accepted | `runtime override` output lists roles a cap would block. |
| Minor 6 hasLegacyHooks scope | Deferred to documentation | Record as a known limit unless implementation shows a cheap fix; launching from a legacy-hook checkout and moving into a migrated worktree is unusual. |
| Minor 7 startup acceptance | Accepted | Acceptance: record override after start, dispatch-profile reflects it, resume in a new process re-applies it; recorder concurrency check applies to new events only. |
| Minor 8 Dayflow validator duplication | Accepted | Dayflow-side test asserts validate.mjs profiles equal the active config's effective profiles. |

## D-04 C4 live Claude session runs as a separate, isolated test process

The task skill says not to open a nested Claude session. The user's C4 answer explicitly asked for "one
short /kordrun:task Claude session loaded from the temporary package directory", so the coordinator runs
it as a separate `claude -p` process. That process is test evidence, not part of this task's workflow:
- it runs in a throwaway Dayflow clone under the session scratch directory, with a pre-push hook that refuses;
- the installed `kordrun@skills-dir` plugin is disabled through a session settings file and the candidate
  is loaded with `--plugin-dir`;
- telemetry is off and `OTEL_*` are removed;
- both audit homes point to a temporary store and both test guards are on;
- the Agent/Task tools, `git push`, `gh` and web tools are refused, and spending is capped per session.
The coordinator model is `sonnet` to limit cost; the profile check concerns the planner role's
dispatch-profile, which does not depend on the coordinator model. The plugin-load check reads the
stream-json `init` message (the loaded plugins and their paths) and the debug log. If exactly one
`kordrun` loaded from the candidate path cannot be shown, the sessions are not run and C4 remains a gate
(D-03 B1). The throwaway audit is not committed; its outputs are summarized in evidence.

## D-05 Review round 1 dispositions (agents/020-reviewer-continue-result.md)

Coordinator decisions; repair round 1 of at most 2. W-tests is idle, so for this round the regression
tests move to the implementer that owns the fix (recorded in the dispatch ownership).

| Finding | Disposition | Owner |
|---|---|---|
| V1 opt-in Dayflow tests unrun on the shipped code | Accepted: the sole check runner (coordinator) runs `legacy-capture`, `dayflow-equality` and `dayflow-live` with `KORDRUN_DAYFLOW_CHECKOUT` on the final stable snapshot | coordinator |
| S1 push with literal branches derived as not applicable | Fix: derive "not applicable" only when every listed branch is a literal with no glob characters and the task's head branch is absent; a match makes it applicable; globs, `branches-ignore` or an unknown head branch are undeterminable | A |
| S2 partial override write blocks the task | Fix: a failure between the two writes must leave a state that the next override or resume recovers without deleting evidence by hand; regression test | A |
| S3 configured launch untested; machine-file diagnostic filtered out | Fix the filter (match the machine-file key pointer too) and add `startConfigured` tests with an injected `runClaude` (env, legacy env and machine-file executable, version probe, failed launch) | A |
| M1 machine-local errors headlined as invalid config | Fix: distinct headline naming the machine-local source | A |
| M2 collector-dir default conflict stops every runtime command | Fix: the runtime must not fail on a pointer it does not use; the conflict stays an error for the collector | B |
| M3 realpath vs lexical same-path rule | Fix: one shared rule (lexical, normalized, case-insensitive on Windows) in both places | B |
| M4 install refusal echoes an env-derived path | Fix: print variable names and sources, not values; tighten RC-11 | B |
| M5 non-string plain-scalar names | Fix: the matrix typing guard also applies to workflow and job names (undeterminable otherwise) | A |
| M6 no audited way out for an unparseable applicable workflow | Fix: allow a `name` decision for a workflow whose name is undeterminable (note required), so the request's "explicit, audited decisions" path exists | A |
| M7 quote inside a plain scalar | Fix if a quote can start a scalar only at its beginning; regression test | A |
| M8 lossy, trimmed blob reads | Fix: read blobs as raw bytes, strict UTF-8 decode, size on raw bytes; invalid UTF-8 is unreadable (unverified) | A |
| M9 stderr on every event with both stores | No change: both stores is an error state the user must resolve, and each event says why nothing is captured | n/a |
| M10 broken default machine file stops capture | Document (intended, never silent) in contract section 5 and USER_WORKFLOWS | coordinator (docs apply) |
| Not reviewed: Dayflow commit, skills/docs text, other code, tests in depth, historical resume | A focused second review pass after repairs covers the repair diff, the Dayflow commit, skill/doc text and the new tests; the historical `report_id` comparison stays a coordinator check | reviewer round 2 |

## D-06 Repair round 1 integration

- W-impl-a's one-line edit to `tests/verification-fixtures.mjs:374` (outside its round-1 list) is accepted: the
  in-process deps must supply raw blob bytes the same way the runtime does after M8.
- The empty-folder `report` refusal seen in the live CLI flow ("The user audit store has no layout.json.") is
  pre-existing behaviour (the runtime at `1a044c8` refuses the same way, evidence/004) and the real store always
  carries its layout. It is documented as a known limit, not changed in this task.
- Snapshot S2 (after round 1) is frozen for review round 2, the full checks and the live reruns. Any further
  packaged change repeats the relocated-artifact runs (D-03 M5).

## D-07 Review round 2 dispositions (agents/023-reviewer-round2-result.md); repair round 2 is the last

| Finding | Disposition | Owner |
|---|---|---|
| R2-1 killed process leaves unreferenced resolution evidence | Fix: the runtime may set aside (never silently delete) a `config/NNN-resolution.json` that no record references and recompute; resume and override recover; regression test simulating the kill state | A |
| R2-2 WORKFLOW.md lists `pull-request` as an override value | Fix: only `local-commit` | A |
| R2-3 skills silent on unconfigured tasks; model/effort missing | Fix: overrides apply to configured tasks; on exit 3 `not-configured` follow the instruction manually (local-only means stop before push) and say it is not recorded by the runtime; list model and effort | A |
| R2-4 applicability wording behind S1 | Fix wording in the ci skill and WORKFLOW.md | A |
| R2-5 fallback job list incomplete for unparseable workflows | Fix: when a file is unparseable, a job decision may name any job key (reason required) | A |
| R2-6 machine-local failure still `config-invalid` in verify JSON | Fix: a distinct precondition code; keep the flag through validateInWorktree | A |
| R2-7 labels-only machine warnings in recorded evidence | Accept and document (labels only, no values; they never trigger an append) | docs (coordinator) |
| R2-8 stale Dayflow AGENT_AUDIT.md routing statement | Fix in the Dayflow branch | D |
| R2-9 Room schema check and android-build flags not in the Dayflow config | No change; listed in the Dayflow PR body as known differences from CI (local rendering only) | n/a |
| R2-10 weak assertions (OV-21, E-05, DE-L1/L2, LC-01b) | Fix: OV-21 asserts the delivery is recorded and uses a protocol-valid order (A); E-05 exact token matching, DE-L1/L2 fail instead of skipping when opt-in is set, LC-01b compares against a committed golden output captured from 1a044c8 so it runs in hosted CI (T) | A, T |
| R2-11 no resume test from a record written by the old runtime | Fix: a committed fixture task created once with the 1a044c8 runtime, resumed by the candidate, expected "unchanged" | T |

## D-08 Narrow third repair round (C6, SF-1)

- The owner chose the narrow third repair (clarifications.md C6) for the concurrent-writer regression SF-1
  (agents/030-reviewer-final-result.md). It was limited to an exclusive per-task lock around the evidence and record
  writes and a two-writer test (agents/032-implementer-a-repair3-prompt.md and result). It is a one-off, owner-approved
  exception to the two-round limit and does not reset that limit.
- Snapshot S4 (fingerprint `7a6c4659…81e43111`, evidence/011-content.json, candidate `0.2.0-dev.0.b1ef4a7a4c04`) is
  frozen for review round 3, the full checks and the live reruns. SF-2 and MI-1 are documentation items for step 8.

## D-09 Review round 3 dispositions (agents/033-reviewer-round3-result.md); no further code repair

D033 reported no merge blocker. No code is changed after S4: the protocol allows at most two repair rounds and C6
approved only the narrow lock. Findings that need code are recorded as known limits and listed in the outcome as
follow-up work.

| Finding | Disposition | Reason |
|---|---|---|
| R3-1 override/resume content computed before the lock | Known limit, documented | Every consumer (override, bind, record, verify, delivery-context, ci-readiness, dispatch-profile) refuses with `config-changed-unresolved` until the next resume, and that resume appends a correct resolution; the stale intermediate record stays in history. Fix (expected record count checked inside the lock) is follow-up work |
| R3-2 dead-process rule trusts a host name WSL shares with Windows | Known limit, documented | Needs a Windows and a WSL writer on one `/mnt/c` checkout within the holder's short write; fix (record the platform in the lock) is follow-up work |
| R3-3 lock diagnostics print an absolute git-dir path from a linked worktree | Known limit, documented; flagged to the owner in the outcome | Only `task-locked` and a non-regular lock file in a linked worktree; it is a gap in "machine values out of diagnostics" for that case. Fix (print `<git-dir>/kordrun/locks/<name>.lock`) is follow-up work |
| R3-4 linked worktrees untested for the lock | Known limit, documented | Same follow-up as R3-3 |
| R3-5 skills silent on exit 3 `task-locked` | Fix (packaged prose): task, bug and follow-up skills | Prevents an agent from applying an unrecorded instruction by hand |
| R3-6 contract §4 and WORKFLOW.md omit the set-aside and `set_aside_evidence` | Fix (prose): contract §4 and §15 output list; plugin/docs/WORKFLOW.md output list | Matches R2-1 behaviour |
| R3-7 contract §15 unknown-job rule behind R2-5 | Fix (prose) | Matches `ci-inventory.mjs` |
| R3-8 "YAML parsing" wording | Fix (prose): "full YAML parsing" | Accuracy |
| R3-9 OV-24 dead-PID reuse | Accepted risk, noted | Unlikely; would fail loudly, not pass falsely |
| SF-2 (D030) R2-7 machine warnings in recorded evidence | Fix (prose) per D-07 | Labels only, never trigger an append |
| MI-1 (D030) historical fixture breaks on version bumps | Fix (prose): note in VALIDATION_CASES.md next to the existing tests/fixtures/README.md text | Expected signal on a version bump: a compatibility decision, never a hand edit of the fixture |
| MI-2 (D030) WSL global git setting | Reported to the owner in the outcome | Change outside the repository, reverted by T |

Verification of the step 8 prose: the packaged prose changes (skills, plugin/docs/WORKFLOW.md) alter the plugin
artifact but not the runtime. The final candidate is rebuilt and its file list is compared with the S4 candidate. If
only those prose files differ, the S4 live Dayflow CLI flow (evidence/012) stays valid for the runtime bytes. The
short Claude run is repeated on the final candidate because it loads the skills. The full checks run on both
platforms on the final content.

## D-10 Prose re-review dispositions (agents/035-reviewer-prose-result.md)

No merge blocker. All five items are fixed in unpackaged documentation after the S5 checks started, so the final
candidate `ac206032…` is unchanged.

- P-1: the S4 WSL counts are recorded in evidence/015-final-checks.md, and the roadmap links it.
- P-2: CI-23 is added to roadmap row 6 and VALIDATION_CASES.
- P-3: the T-08 row now keeps the guarded push (CLI flow) apart from the Claude run, matching roadmap row 4.
- P-4: "on both PR branches" in roadmap row 15 and contract §15 C5; the Dayflow test counts are attributed to the
  worker report agents/028.
- P-5: roadmap row 12 names the S4 candidate and states that the final one differs only in packaged prose.

The full checks run on S5 (`bb2fde9d…`). The final content differs from S5 only in these documentation files; evidence
015 records the final fingerprint and that delta. Docs-only reuse under the protocol's content-delta rule.
