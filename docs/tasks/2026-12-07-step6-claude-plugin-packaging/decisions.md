# Decisions

Owner decisions are in [questions/001.md](questions/001.md) and summarized in [plan.md](plan.md). Everything below is
a coordinator disposition (agent choice), not an owner decision.

## Critique dispositions (agents/002-critic-result.md)

Observation used here: `claude --help` (Claude Code 2.1.337) lists `--setting-sources <sources>`, `--settings`,
`--plugin-dir`, `--strict-mcp-config`, `--allowed-tools`, `--disallowed-tools` and `--permission-mode`. `--bare` skips
hooks, so it is unusable for hook acceptance.

| ID | Disposition | Reason / correction adopted |
| --- | --- | --- |
| B1 | Accepted | Owner action gets a stop condition (no sign-in prompt means stop, do not paste). The VS Code prompt starts with an environment guard that stops unless `CLAUDE_CONFIG_DIR` and `KORDRUN_AUDIT_HOME` match. The coordinator confirms new files under the temporary home before trusting the run. AC-20 adds: no new P-conf transcript under the personal home's projects and no new session in the real store. |
| B2 | Accepted | Independent `kordrun:code-reviewer` runs in the stable verification wave, before the candidate freeze. The candidate is frozen as a recorded, pushed commit. The freeze scope covers `plugin/**`, the runtime modules, the two asset files, `package.json` version and `scripts/plugin-package.mjs`. Any later change to those re-runs AC-12 and AC-14 to AC-21 (including a new owner action) or is deferred with an open item. |
| M1 | Accepted | Digest computed over canonical content with `plugin.json` serialized canonically at its base version; `verify` recomputes it and compares with `source_hash`; `unchanged` requires the recomputed digest and the full file map to match. Fixture: edit a file and fix its hash in `meta.files`, expect refusal. |
| M2 | Accepted | After the owner's sign-in in the temporary home, one terminal run with that `CLAUDE_CONFIG_DIR` is mandatory and must show exactly one `kordrun@skills-dir` at the candidate version, plus a start and bind in a second clone of the configured project. Runs before VS Code evidence capture never touch P-conf in that home. `--plugin-dir` runs are labeled "installed bytes, inline loader". |
| M3 | Accepted | Default-home terminal runs use `--setting-sources` without the user source plus `--settings` disabling `kordrun@skills-dir` and every other enabled non-builtin plugin, with `--strict-mcp-config`. Evidence requires `init.plugins` to show one Kordrun (`kordrun@inline`) and lists whatever else loaded. AC-20 states that these runs write transcripts under the personal home's projects folder and may update its `.claude.json`; that is reported, not claimed isolated. |
| M4 | Accepted | Disposable VS Code settings disable extension auto-update/check, product update and telemetry. AC-20 hashes `~/.vscode/extensions/extensions.json` and the extension folder list and records the extension version before and after. |
| M5 | Accepted | The owner action ends with closing the isolated window. Cleanup stops only processes whose command line contains the isolated `--user-data-dir`, then signs out, then deletes with a containment guard. |
| M6 | Accepted, modified | A dispatch killed before its result would not show SubagentStop or a result runtime ID (AC-17). So S1 runs start, bind, D001 (complete, with SubagentStart/Stop), then records D002 (resume of the same worker) and is stopped by PID after the D002 record appears and before its result. S2 (fresh session) reconciles D002 as cancelled/failed from evidence, records the worker's replacement as dispatch-profile decides, and ends at a checkpoint. No commit, no full bug workflow. |
| M7 | Accepted | P-conf already has config and `.gitignore` committed and pushed to its bare origin's `trunk` with `remote set-head`. Before the owner action, the installed candidate runtime's `prepare` and `start` are run in a throwaway clone with the live environment. |
| M8 | Accepted | Tests clear `CLAUDE_CONFIG_DIR` and pass explicit `HOME`/`USERPROFILE`/environment to children. Live children get a cleaned environment (Claude/VS Code session variables removed); evidence records variable names only. |
| M9 | Accepted | AC-21 evidence: the transcript under the temporary home's projects folder (session ID, sentinel, tool calls), `task.json` `runtime_artifact.source_hash` equal to the candidate, one `SubagentStart` per `agent_id`, the temporary home's skills holding only the candidate, and an in-session `claude plugin list --json` run by the workflow. The one-plugin conclusion is labeled inferred unless `/plugin` is also observed. |
| M10 | Accepted | Terminal entry is labeled "CLI print mode (prompt argument)". An interactive terminal paste is recorded as not exercised; the VS Code run is the real paste. |
| m1 | Accepted | AC-12 forces CRLF in the Windows clone through `.git/info/attributes` (`* text eol=crlf`) and re-checkout; CRLF/BOM tolerance is also credited to the fixture. |
| m2 | Accepted | The candidate is built from a fresh clone of the recorded pushed commit; AC-12 compares Windows and WSL builds with that digest. |
| m3 | Accepted | AC-13 compares both hosted logs' `source_hash` with the frozen candidate; reported in the PR, not the committed snapshot. |
| m4 | Accepted | AC-06 test copies `scripts/plugin-package.mjs` alone into a folder with no `plugin/`; docs say install and verify run from a checkout or the private archive. |
| m5 | Accepted | Use `lstat` for the target; dangling link/junction refused; metadata versions validated before being echoed. |
| m6 | Accepted | AC-19 records `init` session ID equal to S2 and compares the resumed hook `agent_id` with the earlier runtime ID. |
| m7 | Accepted | AC-03 scan covers multi-line, dynamic and `new URL(..., import.meta.url)` references. |
| m8 | Accepted | Store location stated (no user-store layout created; project-local capture expected); local-commit quote included in pasted requests; bare origin refs unchanged; trust prompt mentioned; expected result phrased by root and prefix; run-root path length checked; redacted evidence list kept. |
| m9 | Accepted | Test-writer owns `tests/package.test.mjs` changes; supported-version notes state that live Claude acceptance ran on Windows only; extension bundled CLI version recorded separately; PR stays draft while any step 6 gate is pending. |

A planner resume produces plan revision 2 from these dispositions.

## Interface settlements after the writers joined (coordinator, agent choice)

- S-01: `file_count` counts every file in the artifact folder including `kordrun-install.json` (implementer's choice;
  the test-writer adopted it).
- S-02: Where the plan left the refusal reason open, the implementer's documented mapping (agents/004-implementer-result.md,
  "Which reason each problem gets") is the settled interface. Tests assert that single reason rather than a set.
- S-03: Every refusal of an existing install target points to docs/USER_WORKFLOWS.md "Upgrade and recovery" (as
  implemented); docs pass 2 must create that section.
- S-04: The unforeseen-system-error form `kordrun-plugin: unexpected: <code> <syscall>; ...` (no path) is accepted as
  an addition to the closed reason list.

## Review dispositions, repair round 1 (agents/008-reviewer-result.md; coordinator, agent choice)

Observation: main d7cb89e `ensureDirectory` already walked to the filesystem root and refused any linked ancestor, so
M-1 is pre-existing; it is fixed here because it blocks a linked default Claude directory, which the request covers.

| ID | Disposition | Correction |
| --- | --- | --- |
| M-1 | Accepted | Refuse a link or non-directory only at the Kordrun-owned target `skills/kordrun` (lstat, as today). Existing ancestors, including the Claude directory and `skills`, are followed (links allowed); missing ones are created. A non-directory ancestor is refused with a message naming the folder relative to the config home (`skills`) or "the Claude configuration directory", never an absolute path. Build: the same rule for the output folder (links above it allowed). Tests: a linked Claude directory installs; a linked `skills` installs; a linked target is still refused. |
| m1 | Accepted | Refuse U+0000 in source and stored text (`artifact-invalid` at build, `identity-mismatch` in verify). Test both. |
| m2 | Accepted | Use `'﻿'` escapes. |
| m3 | Accepted | Every refusal of an existing target echoes installed and candidate versions when known; link/non-directory refusals name the folder (relative) and point to "Upgrade and recovery". |
| m4 | Accepted | `safeName` rejects a leading `/`, a drive prefix and any `..` segment. Test. |
| m5 | Accepted | Denylist adds `*token*`, `*.local.json` and `*telemetry*` (case-insensitive). Test. |
| m6 | Accepted in part | Add a test for the staged re-verify path if it can be reached deterministically through an exported seam without weakening production code; otherwise record why not. Add a Linux-only `unexpected` test (unreadable file; skipped on win32 and for root). Add the ensureDirectory/M-1 tests above. Atomicity: rejected as a test (the OS rename is the guarantee; a test cannot interrupt it deterministically). |
| m7 | Accepted | Assert `artifact-invalid` and no absolute path. |
| m8 | Accepted | Update the comment in tests/ci-inventory.test.mjs to say the fixture reflects the workflow as of d7cb89e (comment only). |
| m9a | Accepted | On win32 retry `rename` a bounded number of times (EPERM/EACCES/EBUSY) with a short synchronous wait; then the existing error. |
| m9b | Rejected (documented limit) | A concurrent install racing an empty folder fails safely (no content lost); recorded as a known limit in docs. |
| m10 | Accepted (docs) | Docs pass 2 tells users to compare `source_hash` with a trusted value such as the hosted CI identity line. |
| Verification notes | Accepted | Hosted job duration checked against the 15-minute timeout from the local Windows/WSL durations and the hosted run. After the live sessions, run `verify` and a repeat `install --artifact` on the temporary home's installed copy (added to L14). |
- Settlement S-05 (after repair 1 joined): a non-directory ancestor of the install target is refused as `not-managed`
  (install) and a non-directory build output folder as `artifact-invalid` (build), as implemented. The optional
  `beforeCopy` hook of `installPlugin` is accepted as a test-only seam (never passed by the CLI; a non-function is
  refused as `usage`).

## Re-review dispositions, repair round 2 (agents/014-reviewer-rereview-result.md; coordinator, agent choice)

The reviewer closed AC-24 for the packaging code and tests, conditional on N-1/N-2 being fixed before the freeze or
recorded as open items. Repair round 2 (the last allowed) fixes them before the freeze.

| ID | Disposition | Correction |
| --- | --- | --- |
| N-1 | Accepted | A link to a missing folder at the Claude directory, `skills` or the build output folder is refused with the typed reason (`not-managed` for install, `artifact-invalid` for build), never `unexpected`; nothing written. Tests at the Claude directory and `skills`. |
| N-2 | Accepted | Before staging, refuse when the Claude directory and `skills` are on different devices (`statSync().dev`), typed `not-managed`, nothing left behind; documented as a limit. Test via a seam only if deterministic; otherwise record why not. |
| m5 nit | Accepted | A denylisted name gets a hint that it is refused by design, not "extend the allowlist". |
| Docs 1-6 | Accepted; applied by the coordinator | 1 table corrected (`unowned-files` for links inside an install, `link-target` only at `skills/kordrun`, `not-managed` for a non-folder parent); 2 points to "Interrupted install" for the staged refusal; 3 verifies the installed copy; 4 and 5 worded from evidence when the live placeholders are filled; 6 uses a declared status value. |
- Settlement S-06 (after repair 2 joined): the `installPlugin` option `deviceOf(path, role)` is accepted as a second
  test-only seam (never passed by the CLI; a non-function is refused as `usage`).

## Live sequence refinement (coordinator, agent choice)

- C-05: The installed protocol treats `/kordrun:bug <task-dir>` plus text as follow-up scope, and a bare task path
  resumes the whole next phase (unbounded for a bug task). The recovery runs therefore use follow-up rounds:
  S1 (fresh `/kordrun:bug`, start, bind, D001 investigator completed, D002 resume of the same worker interrupted by
  stopping the S1 process tree after the D002 record appears); S1R = `claude -p --resume <S1>` with
  `/kordrun:follow-up <task>` (same-session path: F001 `continued`, D002 reconciled, the actual worker resumed if
  dispatch-profile allows); S2 = a fresh session with `/kordrun:follow-up <task>` (fresh-session recovery: F002
  `reconstructed`, the replacement that dispatch-profile decides). This replaces L8/L9 of plan revision 2; AC-18 and
  AC-19 are judged on these runs. Whether `-p --resume` keeps the session ID is observed and recorded.
- C-06: The freeze commit is a local checkpoint commit on the task branch (code, tests, CI step, packaged README,
  docs with live placeholders and the audit so far). The candidate is built from a fresh clone of that commit (AC-25,
  m2). It is pushed together with the later delivery commit instead of immediately, because the commit skill's
  delivery gate requires the final outcome report, which can only be written after the live runs. The hosted
  identity check (AC-13) is therefore observed on the final PR head, whose `source_hash` must equal the candidate's.
- C-07: Reviewer note on USER_WORKFLOWS line 99 (enable state is untested Claude Code behaviour): replaced by the
  conditional instruction "If you disabled it earlier, run `claude plugin enable kordrun@skills-dir`." (prose only,
  outside the freeze scope). AC-24 is closed for the frozen scope (agents/018-reviewer-closure-result.md).

## Docs closure dispositions (agents/019-reviewer-docs-result.md; coordinator)

| ID | Disposition | Correction |
| --- | --- | --- |
| B-1 | Accepted | Cleanup recorded in evidence/011 "Cleanup (AC-29)": process check, logout, guarded deletion (including the refused first attempt), post-cleanup snapshot; the path-length check is stated as not recorded. |
| S-1 | Accepted | USER_WORKFLOWS and roadmap rows 8 and 10 name the inline loader (`--plugin-dir`, `kordrun@inline`); the user-scope install is named for the task runs. |
| S-2 | Accepted | Row 12 and evidence/011 report the three default-home transcript folders as known writes and `~/.claude.json` as not measured. |
| S-3 | Accepted | Row 12 status is `delivered (live-checked)`; deviations stay in the evidence column. |
| Nits | Accepted | "the live runs below passed" with a pointer to row 12; "most likely removed by"; row 7 says the AC-26 init agent list and hook stood in for `claude plugin details`, which was not run for the candidate. |
- C-08: The docs gate is closed by the reviewer (agents/020-reviewer-docs-closure-result.md). Its optional nit was
  applied: row 12 says the path-length check was not recorded and no path errors occurred.

## F001: installer publication race (follow-ups/F001; coordinator)

- C-09: m9b above is superseded. Its premise, "fails safely (no content lost)", was wrong on POSIX: the PR review
  reproduced `rename` replacing an empty `skills/kordrun` created during staging, which changed its inode and mode.
  F001 makes publication refuse such a folder (`install-collision`) with an atomic `mkdir` claim; Windows refuses at once
  (follow-ups/F001/plan.md, evidence/015-r1-red-green.md). The remaining POSIX window, in which another process deletes
  the installer's own claim and substitutes a folder, is documented, because Node has no no-replace rename.

### Review dispositions, F001 round 1 (follow-ups/F001/agents/023-code-reviewer-r1-result.md)

| ID | Disposition | Correction |
| --- | --- | --- |
| I-1 | Accepted | Linux tests for the post-claim checks: content written into the claim at `mkdirSync` or before the move, a failing move (claim removed) and a failing claim (D024). |
| N-1 | Accepted | Residual-window comment: "between creating its claim and the rename" (D025). USER_WORKFLOWS uses the same wording. evidence/015 keeps its reviewed wording; the correction is in evidence/016. |
| N-2 | Accepted | USER_WORKFLOWS: the installer's own claim can be left in place with what another process wrote; the refusal row says "whatever is at `skills/kordrun`". The refusal message wording is unchanged: it stays accurate for the common case. |
| N-3 | Accepted | USER_WORKFLOWS names Linux as tested and other POSIX systems, such as macOS, as untested. |
| N-4 | Rejected | An `lstatOrNull` failure on Windows during the retry still ends as a typed `unexpected` with no absolute path. No guarantee is lost. |
| N-5 | Accepted | USER_WORKFLOWS: a second install that starts during publication may be refused as `not-managed`, which is equally safe. |
| N-6 | Accepted | `publishOps: null` added to the usage test (D024). |
| N-7 | No action | The equivalent N-2 test assertion change was already reported in D021. |
- C-10: D024's remaining test gap is accepted. The check before the rename that the claim is still the installer's own
  empty folder cannot be isolated through the seam; removing it changes no outcome, since ENOTEMPTY gives the same
  `install-collision`. It is kept as defense in depth, and the gap is recorded in evidence/016.

### Re-review dispositions, F001 round 1 (follow-ups/F001/agents/026-code-reviewer-r1-rereview-result.md)

| ID | Disposition | Correction |
| --- | --- | --- |
| D-1 | Accepted | The USER_WORKFLOWS intro says the folder the installer created for itself may be left empty or with whatever another process wrote into it. |
| D-2 | Accepted | Correction to C-10 and evidence/016, which keep their reviewed wording. In a real race, the check before the rename also refuses an empty folder swapped in between recording the claim's identity and the check; without the check, that folder would be replaced. So the check narrows the documented residual window. This is a further reason to keep it; the seam cannot reach it, so the test gap stands. |
| D-3 | Accepted | "Interrupted install" says an install stopped during its final step on Linux can leave an empty `skills/kordrun`, which later installs refuse as `not-managed`; remove it by hand. |
- C-11: The F001 review gate is closed by D026 ("acceptable for delivery"). The D-1 and D-3 prose fixes use the
  reviewer's suggested wording and change only USER_WORKFLOWS.md (no code or tests), so no further review round was
  run. One repair round was used.
