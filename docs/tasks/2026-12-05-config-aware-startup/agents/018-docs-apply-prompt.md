# D018 — docs updater (resume of W-docs) — APPLY mode

Apply your reviewed draft (agents/011-docs-draft-result.md) with these coordinator corrections.
Edit only the files your draft names.

1. Edit 7.4: change only the heading line; do not apply the trailing parenthetical.
2. New behavior since your draft (agents/013-implementer-i1-fix-result.md, decisions.md D-04/D-05):
   - Deviation 1 (D-05): start refuses a base/branch whose enforced settings or project.id differ
     from the checkout, which is stricter than "compatible content difference accepted". Say so in
     WORKFLOW.md and CONFIG_LOADER.md. The contract §15 bullet "Target validation" already mentions it.
   - D-05.2: report and fingerprint do not require the file to be committed, since they are
     read-only. Correct the statements in WORKFLOW.md (1.1), CONFIG_LOADER.md (6.2) and
     USER_WORKFLOWS.md (11.3) that list report/fingerprint among the commands needing a committed
     file. They do need a valid file.
   - A post-checkout hook or filter failure during the temporary worktree step refuses start with
     nothing checked out. A failure during the real switch prints the stopped-after-switching output.
   - m6: run prepare before start. In an unconfigured repository the `.kordrun/` exclude is added
     by prepare, so a prompt saved there before prepare makes start report a dirty tree.
3. AUDIT.md 3.2: credential-shaped strings come from the loader's resolution redaction
   (docs/CONFIG_LOADER.md, Redaction). State it as loader behavior. Do not attribute it to
   task-record.mjs.
4. VALIDATION_CASES §18: add RT-21 (tests/plugin.test.mjs, bootstrap compatibility) to the coverage
   table. Note the limitation that the loader's task-layer diagnostics at start are normally
   pre-empted by runtime refusals (planTask / the enforced-setting check), and that only
   invalid-target cases reach the worktree diagnostics.
5. Claim nothing about CI and nothing about Linux. Hosted CI results belong to the PR.

Return the list of files changed, plus anything you could not apply exactly.
