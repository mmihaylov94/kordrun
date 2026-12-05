# Decisions

User decisions are in clarifications.md (C1, C2). Everything below is a coordinator/agent choice
unless it cites C1 or C2.

## D-01 — agent choices for plan questions not put to the user

- **Q2 (model provenance): option A, with critic M2 safeguards.** Following contract §10,
  `configured_*` for a configured task comes from the task's latest recorded
  `configured_profiles`. The hook reads only the latest `config-resolution` record and verifies
  only its evidence hash. If anything fails, it falls back to null. `requested_*` is recorded only
  for values actually sent in a dispatch. The start/resume summary lists, per role, every
  configured model/effort/max_turns that differs from the installed agent definition, labelled
  "not applied; installed value used". Settings that are not applied are therefore never silent.
- **Q4 (scratch): option A.** Prompts and recorder inputs go to `tasks.scratch_dir`, or to
  `.kordrun/` when unset. The binding/event store stays at `.dayflow/agent-audit` until the
  collector/naming migration, which is out of scope. `prepare` reports the scratch path, and the
  skills use it.

## D-02 — critique dispositions (agents/003-critic-resume-result.md)

| Finding | Disposition | Reason |
| --- | --- | --- |
| B1 task.json edits recorded as config change | Accept | Contract §4/§10 fixes branch/base/workflow. After the start record, a changed task.json hash is a hard stop ("task.json is immutable; restore it from git"). `effective.task` is compared with the start evidence. Only the project file and the shared label can cause an append. |
| B2 plan contradicts C1 | Accept | Required by C1. Validate in a temporary detached worktree outside the repository and always remove it. Never rewind refs automatically. A post-switch mismatch writes no task files and prints the exact state plus manual commands that never move a checked-out branch ref. |
| M1 adoption vs handwritten views; limits | Accept | Adoption passes adoptLegacy (lossless backup). A historical task outside the configured root stops with the L-04 text. Base-reuse without launch_arguments is reported "not recorded". |
| M2 Q2-A silent weakening | Accept | See D-01. |
| M3 stdout redaction | Accept | Drop absolute `root` from runtime start output. Build the summary from `resolution.effective`, never `config`. RT-17 scans task files and the start/resume/prepare output. |
| M4 A-03 vs no machine-local input | Accept as deferral | Machine-local input stays excluded (request scope: persistent machine-local format deferred). Passing the env now would turn a relative DAYFLOW_AUDIT_HOME from "store unavailable" into a startup error. A-03 is recorded as a named deferral, not claimed coverage. |
| M5 recorder interface gaps | Accept | Explicit no-op state branch and view row. The input path rejects the type. `main(argv, cwd, {tasksRoot})`. Tests during an active dispatch and after delivery. |
| m1 drop loader `task.record` API | Accept | Write the proposed task.json into the temporary worktree and call the loader unchanged. Post-switch, re-resolve the project layer in the real tree and compare its sources with the worktree result. The loader stays unmodified. |
| m2 fingerprint safePath | Accept | Parameterize safePath with the exclusion. Document that manifests from different modes are not comparable. |
| m3 packaging digest/CRLF test | Accept | |
| m4 runtime writes task.json last | Accept | Runtime path only. The legacy CLI's file bytes are unchanged. |
| m5 keep bootstrap id pattern | Accept | Existing fixtures use undated ids. |
| m6 L-03 test | Accept | |
| m7 A-05 interpretation; platform drift | Accept | Diagnostics are printed, not recorded; documented in contract §15 and VALIDATION_CASES §18. The summary flags a platform that differs from the latest record. |
| m8 doc targets | Accept | Add them to the docs owner list. |
| m9 in-task config edits | Accept | Start and resume require kordrun.config.json tracked and unmodified relative to HEAD. bind/record compare against the latest record. |

## D-03 — plan §5.2 update-ref argument order (coordinator correction)

The test writer (agents/007-test-writer-result.md, ambiguity 1) flagged a defect in plan §5.2.
For the optional existing-local rewind, the plan prints
`git update-ref refs/heads/<b> <baseCommit> <localCommit>`. Git's syntax is
`update-ref <ref> <new> [<old>]`, so that order would move the ref forward rather than restore it.
Corrected form: `git update-ref refs/heads/<b> <localCommit> <baseCommit>`, which restores the old
commit only if the ref still equals the new one, printed after the `git switch` line. Implementer
I1 was told while still working; the tests assert the corrected form.

## D-04 — code review dispositions, repair round 1 (agents/012-reviewer-continue-result.md)

| Finding | Disposition | Owner | Reason |
| --- | --- | --- | --- |
| M1 post-checkout hook exit ≠ 0 | Accept | I1 code, T1 tests | Safety: after a hook failure the branch is already switched and needs the §5.2 output; a failed `worktree add` must still be removed or pruned (C1). |
| m1 literal U+FEFF in regexes | Accept | I1 (plugin-runtime), I2 (task-record) | Fragile invisible character; use `\uFEFF`. |
| m2 deviations not recorded | Accept | Coordinator | Recorded below as D-05; documented in the docs apply. |
| m3 report argument message | Accept | I1 | Validate the argument shape before the root check. |
| m4 adopted task looks unconfigured | Accept | I1 | Existing `config/NNN-resolution.json` files or unreadable records also count as configured. A configured task must never degrade silently. |
| m5 hook cost | Accept | I1 | Check for `config/` before scanning records, and import the loader lazily in the hook path. |
| m6 bootstrap start order | Accept (docs) | Docs apply | The skills already run prepare first; the docs state it. |
| m7 absolute paths in errors | Partly accept | I1, T1 | Map a missing task.json in taskAt to the "incomplete initialization" text, and strengthen RT-09. Git's own occupied-worktree stderr is existing behaviour and stays deferred. |
| m8 test gaps | Accept for non-zero hook exits and the detached-origin line | T1 | Worktree-only task diagnostics are pre-empted by earlier refusals (that is acceptable); recorded as a limitation. Linux runs come from CI. |
| m9 duplicate verification work | Defer | — | Performance only, no correctness effect; avoids churn in this repair round. |

## D-05 — accepted implementer deviations (agents/006-implementer-i1-result.md)

1. **Enforced-setting refusal before the switch.** The loader has no feature-prefix rule, and
   `configuration.project_id` is taken from the checkout. Without this check, a target that
   changes a prefix, the root or the project id would be accepted and then fail later. It is
   stricter than RT-07(c) intended, so the docs must say so.
2. **report and fingerprint skip the committed-file requirement.** Both are read-only. Fingerprinting
   uncommitted content is their purpose. Resolution evidence is only written by start/resume, which
   do require committed configuration.
3. The other deviations (message order for incomplete directories, agent-definition fallback to
   plugin/agents in source runs, extra exports) need no policy decision.

## D-06 — re-review dispositions, repair round 2 (agents/017-reviewer-rereview-result.md)

The reviewer closed its code gate. The remaining items are minor. They are fixed in a second and
final repair round because they concern recovery safety:

| Finding | Disposition | Owner | Reason |
| --- | --- | --- | --- |
| n1 existing-remote recovery text after a failed switch | Accept | I1, T1 test | The printed `git branch -d` can be refused when no upstream is set. Print the same conditional `update-ref -d … <baseCommit>` fallback as for new branches. |
| n2 comment artefact | Accept | I1 | Cosmetic. |
| prune scope note | Accept | I1 | Run `git worktree prune` only when `git worktree list --porcelain` still lists the temporary worktree. That avoids touching admin entries of the user's other worktrees unnecessarily. |
| m8 remaining gaps | Accept as limitation | Docs | Start-time task-layer worktree diagnostics are pre-empted by earlier refusals. Linux results come from CI. |

## D-07 — final review dispositions (agents/021-reviewer-final-result.md)

The reviewer closed its gate. Minor findings 1–4 (prose) were applied exactly by the coordinator
after checking them against the code (evidence/008-coordinator-doc-corrections.md). Minor 5
(CLAUDE.md scope wording) was declined: it is optional, and the current wording matches AGENTS.md.
Minor 6 (the prune-scope tests reach only the remove-succeeds path) is accepted as a recorded test
limitation. Repair rounds used: 2 of 2. The D022 test-only fix completed round 2's own tests; it was
not a new finding round.

## D-08 — F001 review dispositions, follow-up repair round 1 (follow-ups/F001/agents/026-reviewer-f001-result.md)

F001 (follow-ups/F001/) replaces the D-06 "prune scope" decision. Repository-wide `git worktree prune` is
removed entirely, and a cleanup failure now stops start (Issue 2). The D-04 M1 and D-06 entries stay as
historical record. The coordinator noted one edge case before the review (follow-ups/F001/evidence/003);
the reviewer found it independently as minor 3.

| Finding | Disposition | Owner | Reason |
| --- | --- | --- | --- |
| F1 (major) no path guard before `git worktree remove --force` | Accept | I1 code, T1 test | A link or junction at `<parent>/w` would make git force-remove another worktree. The request requires resolved paths to be validated before any destructive cleanup. |
| minor 1 entry not re-checked before deletion | Accept | I1 | Re-read `gitdir` immediately before `rmSync`. This removes the window in which the entry name could be reused. |
| minor 2 false failure on a failed ownership check | Accept | I1 | Report the error only when the fallback was needed or something remains. A clean removal must not fail start. |
| minor 3 an unproven entry named as a leftover | Accept | I1 | An unrelated entry must never appear as ours. Report only a still-listed registration. |
| minor 4 test gaps | Accept | T1 | Assert the success outcome, and cover the listing path (missing or rewritten `.git`) and the link guard. Skip on `EPERM` where links cannot be made. |

## D-09 — F001 round 1 completion and re-review (follow-ups/F001/agents/030, 033, 034)

- **Link-case recovery text (coordinator, raised by the test writer in D029).** Accepted as completing F1 in
  round 1 (D030): the link is removed first, and `git worktree remove --force` is printed only for a missing
  path. This is part of the same finding, not a new finding round.
- **Preload rewrite defect (D032).** A test defect, fixed test-only in D033. Production code was unchanged.
- **Re-review (D034).** Every D026 finding is closed and the code gate is closed at 6423cb08. One new minor
  finding: on Windows, `rmdir "<w>"` is the `Remove-Item` alias in PowerShell, which can prompt and recurse into
  a junction target. **Accepted** (owner I1) because it affects recovery safety: print `cmd /c rmdir "<w>"` and
  warn against `Remove-Item` and `-Recurse`. It is a one-line text change. A final scoped test run on the
  resulting snapshot verifies it, and the reviewer confirms the change. Follow-up repair rounds used: 1 of 2;
  this text change is part of the round 1 closure.

## D-10 — F001 confirmation (follow-ups/F001/agents/037-reviewer-confirm-result.md)

The reviewer closed its code gate and docs check at a8506918. Its wording point was accepted and applied
exactly by the coordinator: three docs implied that the path check runs after `git worktree remove`, but in the
code it runs first. The change is prose only (evidence/012-compare-009.json), and the doc-reading checks were
re-run (evidence/011-post-docs.log). Its note that Git Bash rewrites `cmd /c` was recorded as a limitation: the
command then fails without deleting anything. F001 repair rounds used: 1 of 2.
