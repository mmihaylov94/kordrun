# D023 prompt: docs-updater (W-docs, resume), add the kordrun-locked troubleshooting row

APPLY mode. Edit only `docs/USER_WORKFLOWS.md`, the "Permission profile" troubleshooting table.

`kordrun permissions apply` and `remove` run inside `withHomeLock` (`tools/cli/permissions.mjs:183`), which refuses
at once with reason `kordrun-locked` (`tools/cli/state.mjs:150`) when another kordrun command holds the home lock.

Add one row next to the other refusal rows: "| `kordrun-locked` | Another kordrun command holds the home lock; run it
again when that command has finished. |". Match the table's column count. Change nothing else. Report the final row.
