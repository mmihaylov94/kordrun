# D048: W-docs, follow-up F001 documentation of collector install directory ownership (APPLY)

Follow-up round F001 on the step 7 task, PR #12. The product change (uncommitted, see `git diff`):
- `kordrun check` and first `kordrun init` refuse a collector install directory that exists, is not managed by this
  installation and is not empty (reason `collector-dir-not-empty`, exit 1, nothing changed). `collector-unmanaged` still
  applies when it holds `install.json` or `app`. An interrupted setup of this installation stays recoverable.
- `kordrun remove` (and `collector.mjs uninstall`) deletes only Kordrun-owned collector entries: `app`, `app.new`,
  `app.old`, `app.failed` (only the collector's own files inside them), `install.json`, `install.previous.json` and
  Kordrun's temporary files. It removes the install directory only if it is empty afterward. Unrelated entries are kept
  and reported with the warning `collector-dir-kept`; the collector is still reported removed.
- Known limit (follow-ups/F001/decisions/001): files placed by hand inside the collector's own `app*` folders are not
  protected during an update or recovery.

Edit only docs/USER_WORKFLOWS.md and docs/AGENT_AUDIT.md. Keep it short and factual:
- USER_WORKFLOWS: in the `init` options paragraph (around line 192-198) add the non-empty refusal; in the removal
  paragraph (around line 240-241) say what `remove` deletes and that unrelated entries and the then non-empty directory
  are kept (`collector-dir-kept`).
- AGENT_AUDIT: the matching sentence near line 156-158, plus the known limit.
Do not claim CI or acceptance results. Do not touch the roadmap or README.

Return the exact diff you applied. Start your final message with the line `D048 result: W-docs ownership docs`.
