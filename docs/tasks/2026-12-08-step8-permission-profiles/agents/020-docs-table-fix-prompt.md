# D020 prompt: docs-updater (W-docs, resume), step 8 checklist table cells

APPLY mode. Edit only `docs/WORKFLOW_PLATFORM_ROADMAP.md`, the step 8 checklist table.

The table header has six columns: `# | Open item | Implementation | Acceptance check | Fixture / live | Status`.
Rows 1-8 have six cells. Rows 9-13 have five, so their status renders under "Fixture / live" and Status is empty.

1. Row 9: insert the missing cell. Implementation stays "As row 8"; add an Acceptance check cell "As row 8" so the
   existing live text sits under "Fixture / live" and `delivered (live-checked)` under Status.
2. Rows 10-13: insert a "Fixture / live" cell before Status without changing any other wording:
   - row 10: `Live, not run`
   - row 11: `Live, not run`
   - row 12: `Review`
   - row 13: `Hosted`
   If a row's acceptance cell already carries a word like "Hosted:", keep it as it is.
3. Change nothing else. Then re-read the table and confirm that every row 1-13 has exactly six cells (count the `|`
   separators). Report the six-cell check and the final text of rows 9-13.
