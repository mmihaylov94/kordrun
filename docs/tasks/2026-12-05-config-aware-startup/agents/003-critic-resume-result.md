# Critique of agents/001-planner-result.md (D002/D003, read-only)

I adjusted the findings for the user's answers. Q3/C1: the target configuration is validated in a temporary detached worktree, and refs are never rewound automatically. Q1/C2: a historical task adopts configuration when it is resumed in a now-configured repository. Both proposed agent choices can stand with conditions: Q2-A only with the safeguards in M2, and Q4-A with the documentation fixes in m8.

## Blockers

**B1. Editing `task.json` is treated as a normal configuration change, so a changed task identity gets recorded instead of refused.**
- **Evidence:**
  - The loader hashes `<taskPath>/task.json` as a task-layer source (config-loader.mjs:1376).
  - Plan §5.4 counts any source hash change as "changed" and §5.3 R3 then appends a new record.
  - The loader's launch-argument check (config-loader.mjs:1064-1073) only compares `launch_arguments` with fields in the same file. If both are edited the same way (for example `workflow`, `base_ref`, `branch_mode` or `base_commit`), the check passes, and resume records "configuration changed since the last resolution" naming `task.json`.
  - This conflicts with contract §4 and §10 (branch, base and workflow are fixed for the life of the task) and WORKFLOW.md:28 (keep the original `task.json` identity).
  - RT-13 only tests an inconsistent edit.
- **Fix:**
  - In resume, bind and record, a task-layer `task.json` hash that differs from the start record is a hard stop: "task.json is immutable; restore it from git".
  - Also compare `effective.task` (workflow, branch, base, branch_mode) with the start record's evidence.
  - Only `kordrun.config.json` and the shared label may produce an appended record.
  - Add an RT for a consistent edit of `task.json`.

**B2. The plan's Q3 design contradicts the user's decision.**
- **Evidence:**
  - §3 AC-4, §5.1 S8/S10/S11, §5.2, RT-07(d–g) and §8 still describe switch, then validate, then automatic lossless ref restoration.
  - §5.2 is also unsafe as written. If the checkout is already on the reused branch (exactly what plugin.test.mjs:101-102 does), `git update-ref refs/heads/<b> <localCommit> <baseCommit>` moves the ref of the checked-out branch. That is a soft reset in effect, which breaks the "no reset" rule.
- **Fix:** rewrite S8–S12 and §5.2 to:
  1. Create the worktree with `git worktree add --detach <tmp> <baseCommit>`, with `<tmp>` outside the repository.
  2. Run `loadConfig({repositoryRoot: tmp, task})` there.
  3. Always run `git worktree remove` in a `finally` block, falling back to `git worktree prune`.
  4. Never print or record the temporary path.
  5. After the switch, verify HEAD, branch, clean tree and that the resolution equals the worktree result.
  6. On any mismatch, write no task files and print the exact state plus manual commands. The manual commands must not move a checked-out branch ref: switch or detach first, then `git branch -d` or a conditional `update-ref`.
  7. Decide the configured or bootstrap mode from the target tree, and keep the cheap presence-mismatch refusal before the worktree is created.
  8. Document and test the side effects: `worktree add` runs `post-checkout` hooks and LFS/smudge filters, and costs a full checkout.
  9. Replace RT-07(d–g) with "worktree rejects, the checkout is untouched", plus "a post-switch mismatch writes no task files and prints the cleanup text".

## Major

**M1. Q1/C2 adoption fails on handwritten views and has unstated limits.**
- **Evidence:**
  - Bootstrap starts write a handwritten `status.md` (start-task.mjs:174).
  - `viewTargets` throws "Handwritten audit views exist; use --adopt-legacy" unless `adoptLegacy` is set (task-record.mjs:263).
  - So R5's `appendConfigResolution` fails on any bootstrap task that has no records yet.
- **Fix:**
  - Have the adoption append pass `adoptLegacy: true`. This is lossless: the old views are backed up to `records/legacy`.
  - State and test that a historical `docs/tasks/<id>` task with `tasks.root ≠ docs/tasks` stops with the exact L-04 text.
  - Fixed-field conflicts are checked by the loader against the on-disk record (bug prefix, branch refusal). Without `launch_arguments`, base-reuse cannot be checked; report this as "not recorded".

**M2. Q2-A can silently weaken configured policy.**
- **Evidence:**
  - Effort and `max_turns` always come from the installed frontmatter (plugin/agents/*.md, read at plugin-runtime.mjs:115-117).
  - A configured model can be applied only if the Agent tool accepts that value. Unverified (plan §8); likely only model aliases are accepted.
  - Under Q2-A the hook would record `configured_effort` from the configuration even though it was never applied.
  - The request forbids silently weakening configured policy.
- **Fix:**
  - The start and resume summary must list, per role, every configured model, effort or `max_turns` value that differs from the installed definition, labelled "not applied; installed value used".
  - Record `requested_*` only for values actually sent.
  - The hook should read only the latest `config-resolution` record and its evidence hash, not the full `readRecords`, which hashes every evidence file on each hook event. It should take `tasksRoot` from the binding path's parent and fall back to null on any error.

**M3. Stdout redaction conflicts with RT-17 as written.**
- **Evidence:**
  - Start returns the absolute `root` (start-task.mjs:175) and the runtime prints it (plugin-runtime.mjs:160).
  - `report` prints the absolute output directory (audit-report.mjs:702).
  - RT-17 scans stdout for the absolute root, so it would fail.
- **Fix:**
  - Drop `root` from runtime start output (the existing test only reads `taskPath`, plugin.test.mjs:71), or scope RT-17 to the configuration summary and to `prepare`/`resume` output.
  - Build the summary from `resolution.effective`, never from `config`: `config` keeps credential-shaped strings in clear text (config-loader.mjs:1369-1370).

**M4. The A-03 coverage claim contradicts passing no machine-local input.**
- **Evidence:**
  - §2 passes no `machineLocal`, yet the docs row in §6 claims "A-03 record writing" coverage.
  - `DAYFLOW_AUDIT_HOME` does govern this task's store (agent-audit.mjs:324).
- **Fix (choose one):**
  - Record a named deferral for A-03.
  - Or pass `machineLocal: {env: {DAYFLOW_AUDIT_HOME, DAYFLOW_COLLECTOR_HOME}}`. This records labels only: sha256 is null (config-loader.mjs:856) and values are `<redacted>` (:852). Note that a relative value would then become a startup error (contract §5), while `userStoreDir` currently treats it as unavailable.

**M5. Recorder interface gaps.**
- **Evidence:**
  - `stateFor`'s final `else` treats any unrecognised event type as delivery (task-record.mjs:207-219). A `config-resolution` record would set `state.delivery`, and would throw "Join active dispatches" if resume happens while a dispatch is active.
  - The views code also falls through to `e.state` (:281).
  - `normalize` serves both input validation and stored reads (:69, :234).
  - The runtime calls task-record's `main(args, root)` (plugin-runtime.mjs:152), but `main` has no `tasksRoot` parameter and uses the hardcoded `taskDirectory` regex (:60, :356).
- **Fix:**
  - Give `config-resolution` an explicit no-op branch in `stateFor` and its own row branch in the views.
  - Make the input path reject the type.
  - Add `main(argv, cwd, {tasksRoot})` to the frozen interfaces.
  - Add tests: a resume append during an active dispatch, and after a published delivery, leaves Stage and delivery state unchanged.

## Minor

- **m1. Simplification under C1.** In the temporary worktree, the runtime can write the proposed `task.json` at `<tmp>/<taskPath>/task.json` and call the loader unchanged. The worktree tree equals the post-switch tree, so its resolution can be recorded. This removes the `task.record` loader API change and its tests. Keep that option only if a post-switch re-resolution before the commit point is required.
- **m2. Fingerprint path filter.** `safePath` rejects every `docs/tasks/` path, and `manifest` throws on it (fingerprint.mjs:14-17, :49). RT-19's "plain docs/tasks/x" case would therefore throw unless `safePath` is parameterized too. Manifests do not record which exclusion they used, so document that comparing manifests across modes is invalid.
- **m3. Packaging.**
  - The generated `package.json` and the schema must be in `contents` before the digest (plugin-package.mjs:46), so `source_hash` covers them.
  - The CRLF test (plugin.test.mjs:53-59) copies only `plugin/` and `tools/workflow/`; it must also copy the schema and `package.json`.
  - The artifact's `package.json` needs no `type` field because all modules are `.mjs`.
- **m4. Bootstrap write order.** The runtime bootstrap path should also write `task.json` last; today it is written first (start-task.mjs:169). The legacy CLI must stay byte-identical (A-07).
- **m5. Bootstrap task ID pattern.** Keep the bootstrap pattern `[a-z0-9][a-z0-9-]*`. Existing tests use the undated ID `follow-up-fixture` (plugin.test.mjs:147, :206), so a stricter "task ID" rule in R1 would break them.
- **m6. Missing L-03 test.** No RT covers it: resume with `--base` or `--branch` must be refused, and resume on a different branch must be refused (VALIDATION_CASES L-03).
- **m7. A-05 "errors recorded" and platform drift.**
  - A-05 says "errors recorded", but the plan only prints diagnostics. Record that interpretation in contract §15 and as a VALIDATION_CASES §18 deviation.
  - A resume on another platform leaves the recorded `platform` and resolved commands stale. Show "platform differs from the recorded resolution" in the summary.
- **m8. Missing documentation targets.** Several places hardcode `docs/tasks` or a fixed scratch path:
  - the task-path entry rule in WORKFLOW.md:23 and FOLLOW_UP.md:8;
  - the skill `argument-hint` lines;
  - the AUDIT.md command examples (:12, :118, :141, :202);
  - `.kordrun/prompt.md` in WORKFLOW.md:44.

  The docs owner list should name these. The skills should take the scratch path from `prepare`.
- **m9. In-task edits to `kordrun.config.json`.** The loader reads the working-tree file (config-loader.mjs:433-436). Resume would therefore record hashes of uncommitted content, and record/bind would refuse after every edit. Decide whether resume requires the file to be unmodified relative to HEAD, then document and test it.

No ownership conflicts found. The split works once the interfaces in M5 are added to the frozen set.

Relevant files:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\agents\001-planner-result.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\fingerprint.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\agent-audit.mjs
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md
- c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
