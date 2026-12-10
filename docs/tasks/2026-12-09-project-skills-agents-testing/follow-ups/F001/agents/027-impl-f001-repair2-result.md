Repair round 2 is done: a quoted description followed by a comment is now handled, the new regressions failed before the fix, and all three routing test files pass. I did not run `npm run check`, did not edit the task audit and did not commit.

## Files changed
- **`tools/workflow/frontmatter.mjs`**: in `descriptionOf`, a value that starts with a quote must now match `^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?[ \t]*$`.
  - If it does not match, the description counts as missing. That covers an unbalanced quote or other text after the closing quote.
  - If it matches, the result is `scalarText` of the quoted part, which is null when that part is blank. A value with no trailing comment gives the same result as before.
- **`tests/routing-skills.test.mjs`**:
  - Added `"" # TODO`, `'' # x`, `"   " # x` and the unbalanced `"abc` to the null list.
  - Added `"Compose UI" # note` gives `Compose UI`.
- **`tests/routing-agents.test.mjs`**: added `quoted-todo` (`description: "" # TODO`) to the description-less forms, so it is checked for exclusion, the `--agent` block and the recorder refusal.
- **`plugin/docs/WORKFLOW.md:224`**: states the quoted-description rule: one balanced quoted value with an optional ` #` comment, otherwise missing.

## RED (before the fix, `--test-name-pattern`)
| File | Result | What failed |
| --- | --- | --- |
| routing-skills | tests 1, pass 0, fail 1 | `"" # TODO` was not null |
| routing-agents | tests 2, pass 0, fail 2 | `quoted-todo` was a candidate and was not blocked |

## GREEN (whole files)
| File | Result |
| --- | --- |
| `tests/routing-skills.test.mjs` | tests 20, pass 20, fail 0 |
| `tests/routing-agents.test.mjs` | tests 18, pass 18, fail 0 |
| `tests/routing-record.test.mjs` | tests 19, pass 19, fail 0 |

## Deviations
No change to the fix itself; I added two test cases beyond the prompt:
- A null case for trailing text after the quote, `"Compose" UI`. This is the "trailing text that is not a comment" branch.
- A single-quoted value with a comment, `'It''s quoted' # note`, which gives `It's quoted`.
