# D027: F001 repair round 2 of 2 (resume of W-impl-runtime)

The re-check confirmed your round 1 fixes. One form is still open. Read these, under
docs/tasks/2026-12-09-project-skills-agents-testing/follow-ups/F001/:

- agents/026-reviewer-f001-recheck-result.md
- decisions/002-recheck-dispositions.md

**The fix (re-check M1).** In `descriptionOf` (tools/workflow/frontmatter.mjs), a value that starts with a quote
must match `^("(?:[^"\]|\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?[ \t]*$`.
- No match: return null. This covers an unbalanced quote or trailing text that is not a comment.
- Match: let `q` be the quoted part, and return `scalarText(q)`. This is null when `q` is blank. When the
  value has no trailing comment, the result is identical to today's, so existing purposes do not change.

**Tests to add.**
- In the `descriptionOf` null list in tests/routing-skills.test.mjs: `"" # TODO`, `'' # x`, `"   " # x`, and
  one unbalanced quote such as `"abc`.
- Also a non-null case: `"Compose UI" # note` gives `Compose UI`.
- In tests/routing-agents.test.mjs: `description: "" # TODO` in the description-less forms.
- If WORKFLOW.md:224 needs the comment rule spelled out, adjust that line.

**How to work.** Write the tests first and capture RED with `--test-name-pattern`. Then fix, and capture GREEN
on tests/routing-skills.test.mjs, routing-agents.test.mjs and routing-record.test.mjs. Do not run
`npm run check`. Do not edit the task audit. Touch only frontmatter.mjs, the two test files and, if needed,
WORKFLOW.md.

This is the last repair round. Return:
- files changed;
- the RED and GREEN summary lines;
- any deviation.

Keep it short.
