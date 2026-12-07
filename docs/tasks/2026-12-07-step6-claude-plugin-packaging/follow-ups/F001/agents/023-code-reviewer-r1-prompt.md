# D023: code review of the F001 installer race fix (W-review, resumed)

You reviewed the step 6 candidate earlier in this task. This follow-up, F001, fixes one installer defect on PR #11
(head 85bea28). Review it independently and read-only, against the request and the plan. Base your conclusions on the
code and evidence, not on this summary.

## Read

- Request: docs/tasks/2026-12-07-step6-claude-plugin-packaging/follow-ups/F001/prompt.md
- Plan: follow-ups/F001/plan.md (context in follow-ups/F001/context.md)
- Diff against 85bea28 (scripts, tests, docs only): follow-ups/F001/review-diff-r1.patch
- Current files: scripts/plugin-package.mjs (`renameWithRetry`, `sameIdentity`, `lstatIdentity`, `publish`,
  `installPlugin`); tests/plugin-install.test.mjs (R1-a, R1-b, R1-c, R1 usage, the shared collision assertion helper,
  REASONS); docs/USER_WORKFLOWS.md (refusal table, "Concurrent installs")
- Worker reports: follow-ups/F001/agents/021-test-writer-r1-result.md, 022-implementer-r1-result.md
- Coordinator evidence: evidence/015-r1-red-green.md (RED on 85bea28 for Linux and Windows, a narrowing mutant caught by
  R1-b, GREEN on both hosts, package test, validate, unchanged artifact identity, and a coordinator incident with its
  recovery)

## Check in particular

1. Atomicity: does POSIX publication refuse every destination that exists before the claim `mkdirSync`, or that
   appears while the claim is held, without replacing it, writing to it or changing its mode? Is the residual window
   exactly the one documented (deletion of the installer's own claim followed by a substitute), and is it described
   accurately in the code comment and in USER_WORKFLOWS.md?
2. Failure paths: claim cleanup only when it is still the installer's own empty folder; no claim left behind on a
   failed rename; correct error typing (EEXIST/ENOTEMPTY → `install-collision`, others rethrown); behavior when the
   claim mkdir fails for a reason other than EEXIST.
3. Windows: retry behavior unchanged for transient EPERM/EACCES/EBUSY with no destination; immediate
   `install-collision` when the destination exists; no regression to the earlier Windows guarantees.
4. Preserved behavior: staged-artifact verification, first install, identical reinstall, and the existing refusals
   (edited, foreign, different version, cross-device, symlinks, interrupted install).
5. Tests: whether R1-a/R1-b are deterministic, fail on 85bea28, and whether R1-b really exercises the final publication
   boundary, so that a second existence check plus a plain rename fails. Check the assertions: inode, mode, emptiness,
   kept staging folder, message content. Check the `publishOps` seam is used only for the claim and the final rename,
   and that usage validation is sound.
6. Messages and docs: no absolute paths in refusals; the recovery instruction is correct; the docs match the code.
7. Scope: no change to the plugin artifact contents; nothing outside the owned files.

Report blockers, important findings and nits with file:line evidence, and say plainly whether the change is acceptable
for delivery. Do not edit files.
