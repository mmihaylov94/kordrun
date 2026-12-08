# D018: W-docs APPLY mode (apply your D011 draft, adjusted to snapshot S3)

Mode: APPLY. Edit only: docs/USER_WORKFLOWS.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, README.md, AGENTS.md, CLAUDE.md,
docs/WORKFLOW_CONFIG_CONTRACT.md. Nothing else (no task audit files, no code, no tests).

Apply your D011 patches (agents/011-docs-draft-result.md) with these coordinator adjustments:

1. Code changed after your draft (review repair rounds; see agents/013-implementer-repair-result.md and
   agents/016-implementer-repair2-result.md). Add to the USER_WORKFLOWS troubleshooting table, briefly:
   - `settings-invalid` also covers a file holding a number Kordrun cannot rewrite exactly when it must re-render the
     file (detail `number-not-preserved`; edit the number or reformat the file, then preview).
   - `permissions-write-failed` (a file system error during apply or remove; nothing in the settings file changed;
     if the message says the record may still be pending, run `kordrun permissions status`, then preview again).
   - `permissions-io-failed` (a file system error while reading; error code only).
   - `permissions-record-misplaced` (warning: a valid record whose file name does not match its target; never
     adopted or deleted; inspect `<kordrun-home>/permissions`).
   - `permissions-dir-kept` (warning from `kordrun remove`: `<kordrun-home>/permissions` still holds files).
   - `managed-unreadable` is only for managed files that are not valid JSON or not an object (duplicate keys are read,
     last wins).
   - `settings-not-default` also appears when `--settings` is used with a relative `CLAUDE_CONFIG_DIR`.
2. Add one sentence to "What apply and remove keep": running `apply` again adds back an owned rule you deleted after
   the earlier apply (`preview` shows it first); to keep it out, remove the profile instead.
3. "When Claude can still ask": keep the documented-not-observed framing. Do not add live claims; the coordinator
   adds live results to the roadmap checklist after the live runs. Add: in non-interactive `claude -p` runs, an `ask`
   rule cannot prompt, so the action is refused like a deny (documented in headless mode).
4. Roadmap checklist: keep rows 8, 9 and 10 as `pending: ...` exactly as drafted (the coordinator fills 8 and 9 after
   the live runs). Change row 11 to `pending: not exercised in step 8 (telemetry message text: follow-up FU-1)`.
   Row 12 stays pending (documentation review). Row 6: keep as drafted.
5. Status line and progress paragraph: say "live Windows and WSL2 runs are recorded in the step 8 checklist" instead
   of "pending" only if you prefer neutral wording that stays true either way; do not claim live acceptance.
6. Keep wording concise; do not restate the whole profile anywhere except USER_WORKFLOWS. Verify each old_string is
   unique before editing. Do not rewrite historical step 5-7 text.

Report: each file changed with a one-line summary, any patch you could not apply as drafted and why.
