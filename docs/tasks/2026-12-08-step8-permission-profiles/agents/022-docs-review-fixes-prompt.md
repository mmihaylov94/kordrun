# D022 prompt: docs-updater (W-docs, resume), apply the D021 documentation findings

APPLY mode. Edit only `docs/USER_WORKFLOWS.md` and `docs/WORKFLOW_PLATFORM_ROADMAP.md`. Findings and context:
`agents/021-reviewer-docs-result.md` in the task directory. Line numbers refer to snapshot C2; locate by text.

Apply all of these, using the wording below (adjust only for grammar or to fit the surrounding sentence):

1. USER_WORKFLOWS "When Claude can still ask" intro (about lines 416-417): replace the sentence that says none was
   observed with: "The statements below are documented by Anthropic. Items marked *(live)* were also observed in the
   step 8 runs (Windows 11 and WSL2, `claude -p` only; no interactive prompt was observed). \"Bare Bash allow\" means the
   profile's `Bash` rule." Then mark, after checking each against `evidence/009-live-results.md`: the ask-rule item
   *(live: a matching ask rule was refused under `-p`)*; the deny item *(live)*; the item the reviewer cited at about
   line 432 *(live)* only if evidence 009 supports it; the `bash -c` item *(live: a wrapped `git clean -f` ran)*.
2. About lines 392-393: "A refusal exits 1 (`plan-hash-required` is a usage error, exit 2). A refusal changes nothing,
   except `record-not-finalized` (the settings file may already be updated) and a `permissions-write-failed` whose
   message says the record may still be pending."
3. `record-not-finalized` cell (about line 400): "The settings file was updated (or needed no change), but the
   ownership record could not be finalized. Run `preview` and the command again to finish it."
4. `managed-unreadable` cell (about line 410): "A managed source could not be read: a managed file or registry value is
   not valid JSON or not a JSON object, a file is unreadable or over 1 MiB, or the Windows registry check failed
   (duplicate keys are read, the last wins). `apply` refuses; ask the administrator." Confirm the 1 MiB limit and the
   duplicate-key behavior in `tools/cli/permissions-settings.mjs` first; drop any clause the code does not support.
5. Roadmap step 8 checklist row 6: Fixture / live cell "Fixture. Live previews read the host sources (absent on both
   machines); refusal paths fixture-only"; Status "delivered (fixture-tested); pending: live run with a present managed
   file or registry value". Keep six cells.
6. About lines 339-340: "…publishing is not generally outside automatic approval: `git push` runs without a prompt
   (observed live), and so does `gh pr create` under the bare `Bash` allow (not exercised live)."
7. a. Deny bullet (about line 341): start with "(`git reset --hard` and `git clean -f` are denied by owner decision U-2)".
   b. Delete the line about 446 only if it repeats the line about 332 word for word.
   c. Roadmap F-03 row: replace "live CLI runs are tracked in step 8 checklist rows 8 and 9" with "live CLI consumption
      of `CLAUDE_CONFIG_DIR` was observed with `claude -p` on Windows 11 and WSL2 (step 8 checklist rows 8 and 9)".
   d. Troubleshooting rows `kordrun-locked` ("Another kordrun command holds the home lock; run it again when that
      command has finished.") and `config-home-relative` ("`CLAUDE_CONFIG_DIR` is relative; set an absolute path, or
      pass `--settings`.") — add each only if that exact reason code is emitted by `tools/cli/permissions.mjs`,
      `permissions-settings.mjs` or `lifecycle.mjs` on the permissions path; otherwise skip and say so.

Report: each item applied or skipped (with the reason), and the final text of every changed line or cell.
