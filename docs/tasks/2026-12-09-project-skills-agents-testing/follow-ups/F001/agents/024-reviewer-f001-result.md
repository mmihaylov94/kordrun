**Gate decision: open.** The two reported forms of each defect are fixed and covered by tests, but each fix still has one form that gets through. Both are small changes.

## Blockers
None.

## Major

**M1. F2: a description that YAML reads as null still counts as present.**
- `routing.mjs:84` treats the description as missing only when `scalarText(values.description)` is null. `parseFrontmatter` keeps the raw text, so these three forms pass as status `ok`:
  - `description: ~`
  - `description: null` (also `Null` and `NULL`)
  - `description: # TODO`
- YAML reads all three as null, so Claude Code sees no description. Such a specialist is still selected, approved by `dispatch-profile --agent` and accepted by the recorder, which is the defect the user reported. `description: # TODO` is a plausible placeholder in a real file.
- The same gap applies to skill descriptions in `inspectSkill` (`routing.mjs:118`).
- **Fix:**
  - Add a helper that treats a raw description as missing when it is empty, `~`, `null`/`Null`/`NULL`, or starts with `#`.
  - Treat raw text starting with `[`, `{`, `!`, `&` or `*` as missing too (fail closed).
  - Use the helper at `routing.mjs:84` and in `inspectSkill`.
  - Add the three forms to `NO_DESCRIPTION` (`tests/routing-agents.test.mjs:418-424`).

**M2. F1: a merge key can set the flag without being seen.**
- `modelInvocation` reports "absent" when no line spells the name and no line starts with an opaque key. `OPAQUE_KEY` (`frontmatter.mjs:70`) does not cover the merge key `<<`. Two forms therefore read as absent, so the skill stays eligible:
  - `<<: {"disable-model\u002dinvocation": true}`
  - `defaults: &d {"disable-model\u002dinvocation": true}` followed by `<<: *d`
- A YAML parser that supports merge keys (js-yaml does by default) gives the skill `disable-model-invocation: true`. Kordrun cannot determine that, yet does not exclude it.
- These forms take deliberate effort to write, and I have not checked which YAML parser Claude Code uses. They still break the request's rule that an undetermined setting must be excluded.
- **Fix:**
  - Change the pattern to `/^(?:[?{[!&*]|<<|'<<'|"<<"|"[^"]*\\)/`.
  - Add both forms to the `undetermined` cases (`tests/routing-skills.test.mjs:364-371`).
  - Add "merge (`<<`)" to `WORKFLOW.md:219`.

## Minor
- **m1. The docs claim more than the escape check does.** `WORKFLOW.md:219-220` says "a double-quoted key with an escape anywhere in the frontmatter". The code checks only keys at the start of a line (`frontmatter.mjs:70`). With M2's merge fix that is enough, since nested keys cannot reach the top level. **Fix:** say "at the start of a line".
- **m2. A valid multi-line description is excluded.** YAML accepts `description:` followed by indented plain text on the next lines. `parseFrontmatter` reads it as null, so a loadable specialist is excluded as `description-missing`. That is safe, but `WORKFLOW.md:246` ("present and not blank") does not say it. **Fix:** document "the description is on the key line or in a `>`/`|` block", or join the indented lines when a key's value is empty.
- **m3. The parser's other users were not run locally.** `installedProfiles` now uses the widened parser. S4 ran the routing suites, plugin, plugin-install, dayflow-equality and workflow, but not dispatch-profile, profile-record or config-runtime. **Fix:** include them in the scoped rerun after M1/M2, or rely on hosted CI on the final head, which the request already requires.

## What I checked and found sound
- **Both reported forms of F1** (the quoted key and the space before the colon) are manual-only in routing (`routing.mjs:113-117`) and refused by the recorder (`task-record.mjs:949-950`). The tests cover them: `routing-skills.test.mjs:359-411` and `routing-record.test.mjs:451`.
- **Ordinary skills and explicit `false` stay eligible**, including `False` and a quoted-key `false`.
- **The other forms I checked all fail closed:**
  - block scalars, continuation lines and indented or nested keys;
  - CRLF, a stray `\r` inside a line, BOM, tabs and comments;
  - duplicate keys and a mention in any letter case;
  - escaped keys at the start of a line, and broken or unclosed frontmatter.
- **Block boundaries cannot be used to hide the flag.** Kordrun closes the block at the first line that is exactly `---`, so any looser closing rule ends at the same line or earlier. Kordrun therefore reads at least the lines Claude Code reads.
- **F2 holds on every path for the forms tested:** automatic selection with built-in fallback (`routing-agents.test.mjs:431-444`), a `dispatch-profile --agent` block, a refused forged record, and a valid specialist that still dispatches (:446-466).
  - A replacement re-checks the definition live, so it is also refused.
  - A resume keeps the definition recorded when the worker started (by design, M6), which is acceptable because the agent instance is already loaded.
- **Built-in profiles are unchanged.** The built-in definitions contain no quoted or spaced keys. The byte-identity test on the real definitions, `plugin.test.mjs` and DE-02 pass in S4.

## The implementer's deviations
All five are acceptable, in that each errs toward exclusion:
- **Opaque keys as undetermined:** acceptable, but the list is incomplete without `<<` (M2).
- **Continuation lines:** acceptable. YAML does read the two lines as one string.
- **A mention in any letter case:** acceptable and documented. A key in another case is a different key, so this only excludes skills that Claude Code would treat as unset.
- **A skill whose description mentions the setting is excluded:** acceptable under the request's fail-closed rule, and documented at `WORKFLOW.md:219`.
- **`True` and `TRUE` now count as manual-only:** correct for YAML 1.2.

**To close the gate:** apply the M1 and M2 fixes with their tests and the `WORKFLOW.md:219` wording, then rerun `routing-skills`, `routing-agents`, `routing-record`, `plugin` and `dispatch-profile` on the new snapshot.
