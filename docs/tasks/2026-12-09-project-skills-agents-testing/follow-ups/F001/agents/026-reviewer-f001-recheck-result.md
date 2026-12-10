**Gate decision: open, for one fix.** M1, M2, m1 and m2 are fixed in the files. One blank-description form still gets through `descriptionOf`, so F2's "blank is refused" rule is not fully met. The shared description rule is otherwise sound, and the extended `OPAQUE_KEY` adds no defect.

## Accepted fixes, checked in the files
- **M1 (null descriptions):** fixed.
  - `descriptionOf` (`frontmatter.mjs:108-114`) treats empty, `~`, `null`/`Null`/`NULL`, comment-only, and flow, tag, anchor or alias forms as missing.
  - Agents use it at `routing.mjs:84` and skills at `routing.mjs:109`.
  - Tests: `routing-skills.test.mjs:420-432` (unit) and the new agent forms in `routing-agents.test.mjs`.
  - A present plain value is returned raw, so existing skill purposes do not change.
- **M2 (merge key):** fixed.
  - `OPAQUE_KEY` (`frontmatter.mjs:70`) now includes `<<`, `'<<'` and `"<<"` at the start of a line. It affects only `modelInvocation`, not `parseFrontmatter`, and real skills rarely have a line starting with `<<`, so it should not exclude them.
  - Both merge forms are added to the `undetermined` test cases.
- **m1 (escape wording):** fixed at `WORKFLOW.md:219-221`, which now says "at the start of any frontmatter line".
- **m2 (multi-line description):** documented at `WORKFLOW.md:221-222` and `USER_WORKFLOWS.md:611-612`.
- **Checks:** evidence/005 shows validate and the shard check pass, 323 tests with 310 pass, 0 fail, 13 skipped, and the reproduction passes 3 of 3. The implementer also ran dispatch-profile and profile-record (75 of 75), which closes my earlier m3.

## Blockers
None.

## Major

**M1. A quoted blank description followed by a comment still counts as present.**
- `descriptionOf` (`frontmatter.mjs:110`) passes any value that starts with a quote to `scalarText`. `scalarText` unquotes only when the value also ends with a quote (:59-61), so `"" # TODO`, `'' # x` and `"   " # x` come back unchanged and non-null.
- YAML reads each of these as a blank string, so Claude Code sees no description. Such a specialist is still selected, approved by `dispatch-profile --agent` and accepted by the recorder. `description: "" # TODO` is a plausible placeholder.
- `WORKFLOW.md:224` says quoted descriptions are unquoted and trimmed, which implies these forms count as missing. The code disagrees.
- **Fix:** at `frontmatter.mjs:110`:
  - Match the value against `/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?[ \t]*$/`. If it does not match (an unbalanced quote or trailing text, which YAML rejects), return null.
  - If `scalarText` of the quoted part is null, return null.
  - Otherwise return `scalarText(raw)` as now, so purposes stay the same.
  - Add `'"" # TODO'`, `"'' # x"` and `'"   " # x'` to the null list at `routing-skills.test.mjs:423-424`, and the `"" # TODO` form to `NO_DESCRIPTION` in `routing-agents.test.mjs`.
  - Then rerun `routing-skills`, `routing-agents` and `routing-record`.

## Minor
None that need fixing in this round.

## The two deviations
- **A trailing comment after a null value is dropped first:** acceptable. YAML reads `null # x` and `~ # x` as null.
- **Block descriptions that start with `#`, `[`, `{`, `!`, `&` or `*` count as missing:** acceptable. This only excludes descriptions YAML would accept, and the docs state the rule.
- **The open question on tag forms** such as `!!str …`: excluding them is the same kind of over-strict choice and is acceptable, since `USER_WORKFLOWS` tells users to quote such text.
