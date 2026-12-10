**Gate decision: closed.** The quoted-description fix is correct, present descriptions and purposes are unchanged, the tests prove the behaviour, and no new defect was added. One narrow gap remains, and it does not justify another round.

## The fix
- **The repair is correct.** `descriptionOf` (`frontmatter.mjs:100, 112-115`) now accepts a value that starts with a quote only if it is one balanced `"..."` (escapes allowed) or `'...'` (`''` allowed), optionally followed by whitespace and a `#` comment.
  - `"" # TODO`, `'' # x` and `"   " # x` now count as missing.
  - Text after the closing quote that is not a comment (`"Compose" UI`), a comment with no space before it (`"abc"#x`) and an unbalanced quote (`"abc`) also count as missing. YAML rejects all of these.
- **Present descriptions and purposes are unchanged.**
  - A balanced quoted value with no comment gives the same `scalarText` result as before.
  - The plain-value path (:117-119) is untouched, so `translate` and `copywriting` keep their purposes.
  - Only a quoted value followed by a comment changes: its purpose is now the unquoted text (`Compose UI`) instead of the raw text. That is a correction, not a regression.
- **The tests are meaningful.**
  - `routing-skills.test.mjs:424` adds the three blank forms with comments plus the two malformed forms to the null list.
  - `:430-431` checks that a comment after a present quoted value is dropped, for both quote styles.
  - `routing-agents.test.mjs:431` adds `quoted-todo`, so the form goes through exclusion, the `--agent` block and the recorder refusal.
  - The implementer's RED run shows these failed before the fix.
- **The docs match.** `WORKFLOW.md:224-226` states the same rule as the code.
- **Check results.** Evidence/007 shows validate and the shard check pass, 323 tests with 310 pass, 0 fail and 13 skipped, and the reproduction passes 3 of 3.

## Blockers
None.

## Major
None.

## Minor
- **A double-quoted description using a YAML-only escape still counts as present.** `scalarText` (`frontmatter.mjs:60-61`) unquotes double-quoted text with `JSON.parse`. When that throws, it returns the raw quoted text, which counts as present. So `description: "\x20"`, which YAML reads as a single space, still passes.
  - It has to be written on purpose; nobody would use it as a placeholder.
  - **Optional fix, later:** in `descriptionOf`, treat a double-quoted part that `JSON.parse` cannot read as missing.
