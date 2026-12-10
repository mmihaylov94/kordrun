Repair round 1 is done. M1, M2, m1 and m2 are fixed, the new regressions failed before the fix and pass after it, and all scoped runs pass. I did not run `npm run check`, did not edit the task audit and did not commit.

## Files changed
- **`tools/workflow/frontmatter.mjs`**
  - M2: `OPAQUE_KEY` is now `/^(?:[?{[!&*]|<<|'<<'|"<<"|"[^"]*\\)/`. A merge key at the start of any frontmatter line makes the invocation setting undetermined.
  - M1: new shared export `descriptionOf(raw)`, which returns the description or null when it counts as missing.
    - A quoted value is unquoted and trimmed as before, and blank counts as missing.
    - For a plain value, a ` #` comment is dropped first. Then empty, `~`, `null`/`Null`/`NULL`, or text starting with `#`, `[`, `{`, `!`, `&` or `*` counts as missing.
    - A present plain value is returned unchanged, so skill purposes do not change.
- **`tools/workflow/routing.mjs`**: `inspectAgentDefinition` and `inspectSkill` both use `descriptionOf`.
- **`tests/routing-agents.test.mjs`**: added `~`, `null`, `# TODO`, a flow form (`[Compose, UI]`) and a tag form (`!!str Compose UI`). Each is excluded with fallback to the built-in agent, blocked by `--agent`, and refused by the recorder.
- **`tests/routing-skills.test.mjs`**:
  - The two reviewer merge forms, plus `'<<'` and `"<<"`, are added to the `undetermined` cases.
  - A new unit test for `descriptionOf`.
  - A new routing test: skill descriptions `~`, `null`, `NULL`, `# TODO`, a flow form and a tag form are `description-missing`. A quoted `"null"` stays eligible, and the translate and copywriting purposes are unchanged.
- **Docs:**
  - `plugin/docs/WORKFLOW.md`: the escape wording now says "at the start of … line", the merge key is named, and the description rule is stated for both skills and agents.
  - `docs/USER_WORKFLOWS.md`: the description must be on its key line or in a `>`/`|` block, otherwise it is excluded as `description-missing`. It also gives the null and flow forms.
  - `docs/workflow-config/VALIDATION_CASES.md` §20 lists the new cases.

## RED (F001 tests only, `--test-name-pattern=F001`, before the fix)
| File | Result | What failed |
| --- | --- | --- |
| routing-skills | tests 5, pass 2, fail 3 | The first merge form read as absent, `descriptionOf` was not exported, and the `~` skill was eligible. |
| routing-agents | tests 2, pass 0, fail 2 | The `~` agent was a candidate, and `--agent` gave a dispatch instead of a block. |

## GREEN (whole files, after the fix)
| File | Result |
| --- | --- |
| `tests/routing-skills.test.mjs` | tests 20, pass 20, fail 0 |
| `tests/routing-agents.test.mjs` | tests 18, pass 18, fail 0 |
| `tests/routing-record.test.mjs` (unchanged, rerun because the runtime changed) | tests 19, pass 19, fail 0 |
| `tests/dispatch-profile.test.mjs` + `tests/profile-record.test.mjs` | tests 75, pass 75, fail 0 |

## Deviations
- **Comments after a null value:** a trailing ` #` comment is dropped before the null check, so `description: null # placeholder` and `description: ~ # x` also count as missing. YAML reads both as null.
- **Block descriptions:** `parseFrontmatter` returns a `>`/`|` block as joined text, so the plain-value rules also apply to it. A block that starts with `#`, `[`, `{`, `!`, `&` or `*` therefore counts as missing, although YAML treats that block as plain text. This errs toward exclusion.

## Open questions
1. **Tag forms:** a description such as `!!str Compose UI` is excluded, although YAML reads it as text. That is the fail-closed choice the disposition asked for, and the docs say to quote such text to keep it.
2. **Coordinator check set:** `plugin.test.mjs` and `config-runtime` were not run here. Both are in the coordinator's frozen-snapshot set or left to hosted CI.
