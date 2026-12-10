F1 and F2 are fixed. All six new regressions failed before the fix and pass after it, and the three changed test files are fully green (55 of 55). I did not run `npm run check`, `npm run validate`, `npm run test:shards`, `plugin.test.mjs` or the reproduction script, did not touch the task audit, and did not commit.

## Files changed
- **`tools/workflow/frontmatter.mjs`**:
  - `parseFrontmatter` now also reads `'single'` and `"double"` quoted keys, and keys with spaces or tabs before the colon.
  - New export `modelInvocation(source)`.
  - The delimiter handling is shared between the two through a small helper.
- **`tools/workflow/routing.mjs`**:
  - `inspectSkill` now uses `modelInvocation`: `true` gives `manual-only`, `undetermined` gives `manual-only-unparsed`, and `absent` or `false` continues.
  - `inspectAgentDefinition` returns the new status `description-missing` (checked after `name-mismatch`) when the unquoted description is missing or blank.
  - The drift reasons gain agent `description-missing` and skill `manual-only-unparsed`.
- **`tools/workflow/dispatch-profile.mjs`**: the block message for `agent.definition-description-missing` says the description is missing or blank. The generic block message now also mentions the description.
- **`tools/workflow/task-record.mjs`**: specific refusals for a skill that is `manual-only-unparsed` ("…is not eligible (manual-only-unparsed): its invocation setting cannot be determined; …") and for an agent that is `description-missing`.
- **Tests:**
  - `tests/routing-skills.test.mjs` (+3): quoted and spaced keys in `parseFrontmatter`; `modelInvocation` unit cases covering 41 inputs plus body, CRLF and broken frontmatter; routing exclusion and eligibility.
  - `tests/routing-record.test.mjs` (+1): the recorder refuses the quoted-key, spaced-key, mixed and undetermined variants with the audit untouched, and accepts an ordinary skill plus explicit `false`.
  - `tests/routing-agents.test.mjs` (+2): five description-less forms are excluded with fallback to the built-in agent; `--agent` is blocked; a forged record is refused; the valid specialist still dispatches and records.
- **Docs:** `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`, `docs/USER_WORKFLOWS.md` and `docs/workflow-config/VALIDATION_CASES.md` §20 now describe the YAML key forms, the fail-closed rule and the description requirement.

## `modelInvocation` rules
Only lines between the frontmatter delimiters are read, never the body.
- **`true` or `false`** requires all of these:
  - Exactly one line mentions `disable-model-invocation`, matched case-insensitively.
  - That line matches `^(disable-model-invocation|'disable-model-invocation'|"disable-model-invocation")[ \t]*:[ \t]+(true|True|TRUE|false|False|FALSE)(?:[ \t]+#.*)?[ \t]*$`.
  - No indented non-blank continuation line follows it before the next column-0 line.
- **`absent`**: no line mentions the setting, and no line starts with an opaque key: `?`, `{`, `[`, `!`, `&`, `*`, or a double-quoted key containing `\`.
- **`undetermined`**: everything else, including an opaque key anywhere and missing or unclosed frontmatter.

## RED and GREEN
| File | RED (F001 tests only) | GREEN (whole file) |
| --- | --- | --- |
| `tests/routing-skills.test.mjs` | tests 3, pass 0, fail 3 | tests 18, pass 18, fail 0 |
| `tests/routing-record.test.mjs` | tests 1, pass 0, fail 1 | tests 19, pass 19, fail 0 |
| `tests/routing-agents.test.mjs` | tests 2, pass 0, fail 2 | tests 18, pass 18, fail 0 |

The RED failures were the expected ones: `modelInvocation` was not exported, quoted keys were not read, `quoted-key` was eligible, the record unexpectedly succeeded, and the description-less agent was selected. RED used `--test-name-pattern=F001`.

## Deviations from plan.md
- **Opaque keys:** they make the setting undetermined even when the line does not spell the setting. An escape such as `"disable-model\u002dinvocation"` or a multi-line complex key can hide the name from a plain text search. The plan lists these forms as undetermined but does not say how to detect them.
- **Continuation lines:** `disable-model-invocation: false` followed by an indented line is undetermined, because YAML reads the two lines as one string.
- **Mixed case:** I count a mention of the setting in any letter case. As a result, `Disable-Model-Invocation: true` and `x-disable-model-invocation: true` are undetermined.

## Open questions
1. **Skills that discuss the setting:** a skill whose frontmatter mentions `disable-model-invocation` anywhere else, for example in its description, is now excluded as `manual-only-unparsed`. That follows the plan's fail-closed rule, but a skill that writes about the setting would be excluded. The docs state this.
2. **`True` is now manual-only:** `disable-model-invocation: True` or `TRUE` gives `manual-only`, where it was `manual-only-unparsed` before. The plan asks for this, and no existing assertion depended on it.
3. **`parseFrontmatter` also feeds `installedProfiles` and `plugin.test.mjs`:** quoted or spaced keys in agent definitions are now read there too. The built-in byte-identity test in routing-skills still passes. `plugin.test.mjs` is the coordinator's run.
