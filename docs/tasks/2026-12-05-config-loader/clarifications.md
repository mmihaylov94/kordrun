# Clarifications

## Q1 — schema annotations (asked 2026-12-05 after D001)

Source: planner D001 ([result](agents/001-planner-result.md), contradiction C-7). Asked by the
coordinator through the AskUserQuestion tool; one question in the batch (no other material policy gap).

Question as shown to the user:

> Q1 (from the planner): the approved schema file docs/workflow-config/project-config.v1.schema.json says
> in its `title` and root `$comment` that it is "Design only; not implemented. No workflow tool reads this
> schema". Once the loader reads it, that text is false. May this PR edit only those two annotations
> (keywords and field set unchanged; provenance file left as the extraction record)?

Options:

1. **Edit annotations (Recommended)** — Change only the schema `title` and root `$comment` to say it is read
   by the loader in tools/workflow/config-loader.mjs and consumers are not migrated. A test checks the
   keywords stay the same. The examples stay byte-identical.
2. **Keep schema byte-identical** — Leave the schema and examples exactly as extracted. Correct the status
   only in the contract, VALIDATION_CASES and the new loader doc. The shipped schema keeps the outdated
   'not implemented' text.

**User answer (actual):** "Edit annotations (Recommended)".
