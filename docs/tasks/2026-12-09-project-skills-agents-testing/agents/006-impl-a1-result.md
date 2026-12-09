A1 is done, and the four scoped test files pass. One plugin-install test fails only while B edits plugin/ during the run, and passes when run on its own. Three items need others:
- B's `tests/plugin.test.mjs` needs a two-file addition.
- A W-tests expectation conflicts with my output, and the coordinator needs to choose.
- Five routing tests wait for A2's recorder fields.

Nothing is committed.

## Files changed
- `C:\Users\mmiha\Programming\kordrun\tools\workflow\frontmatter.mjs`: new. It imports only `node:` modules, nothing local.
- `C:\Users\mmiha\Programming\kordrun\tools\workflow\routing.mjs`: new. It imports `frontmatter.mjs` and `dispatch-profile.mjs`.
- `C:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs`: `installedProfiles` now uses the shared parser, and the private `frontmatter()` is removed. I also added one import line at the top of the file, which is just outside my owned region.
- `C:\Users\mmiha\Programming\kordrun\tools\workflow\dispatch-profile.mjs`: adds `--agent`. It still has no local imports and no `process`.
- `C:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`:
  - `routing.mjs` is loaded at startup, the same way as `project-context.mjs`, so the hook path never loads it.
  - The dispatch-profile and routing commands get the dependencies `inspectAgent`, `inspectSkill` and `scanSkills`.
  - Adds the `routing` command and its help text.
- `C:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`: `runtimeFiles` gains `frontmatter.mjs` and `routing.mjs`. `package.json` needed no change, because its `files` list uses a glob.

## Exported interfaces

`frontmatter.mjs`:
- `parseFrontmatter(source)` returns `{ok:true, values}` or `{ok:false, reason:'no-opening-delimiter'|'unclosed'}`.
- `scalarText(value)` strips balanced single or double quotes.
- `maxTurnsOf(values)` returns `{max_turns, max_turns_raw}`.

`routing.mjs`:
- `inspectAgentDefinition(root, name, git)` returns `{status, definition, definition_sha256, model, effort, max_turns, max_turns_raw}`.
- `inspectSkill(root, name, git)` returns `{status:'eligible'|'missing'|<exclusion reason>, name, path, purpose, user_invocable, sha256}`.
- `scanSkills(root, git)` returns `{eligible, excluded}`.
- `rankSpecialists({specialists, role, tags, inspect, evaluate})` returns `{candidates, excluded}`.
- `routingMain(args, deps)` runs the command.
- `repositoryDeps(root, git)` returns `{agent(name), skill(name)}`, for A2.
- `installedFromDefinition(def)` converts a definition into the profile input shape.
- `purposeOf(description)` collapses whitespace and caps the text at 200 UTF-16 units.
- `agentDefinitionPath(name)` and `skillPath(name)`.
- Constants: `ID_PATTERN`, `PURPOSE_LIMIT`, `MAX_TAGS`, `SKILLS_DIRECTORY`, `AGENTS_DIRECTORY`.

dispatch-profile `--agent`:
- `usage.agent`: a new worker with an agent that is not declared for the role.
- `usage.agent-anchor`: an agent that differs from the anchor.
- A definition that fails its check gives `blocked` (exit 1) with diagnostic `agent.definition-<status>`.

Git use is only `ls-tree --name-only HEAD -- <path>` and `status --porcelain=v1 -- <path>`, through the injected helper, following the `detectConfig` pattern.

## Choices where the plan was open
- **The `agent` key appears only for a project agent.** The plan says "`agent` … or null for built-in", which conflicts with byte-identity. I kept byte-identity: the key is added after `agent_type`, and only for project agents.
- **Vocabulary** is the sorted union of tags from the specialists that declare the requested role.
- **Fallback reason order:** `unconfigured`, then `no-specialists-declared` (the resolution declares none), then `no-tags`, then `no-eligible-specialist`, then `candidates-blocked`.
- **`--tags` without `--role`** is rejected with `usage.tags`.
- **Skills:** a SKILL.md that is a link, larger than 256 KiB, or not UTF-8 is excluded as `frontmatter-unparsed`. A present but empty `disable-model-invocation` counts as `manual-only-unparsed`.
- **Candidate diagnostics** include warnings such as `max_turns.installed-lower`, the same way dispatch-profile shows them today.
- **Profile messages** still say `kordrun:<role> installed definition …` for a project agent. This is cosmetic.

## Tests edited
`C:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`, both edits because the new modules broke them:
- added `frontmatter` and `routing` to the copied runtime file list;
- changed the expected artifact file count from 48 to 50.

No other owned test needed changes.

## Scoped results
- **The four scoped files** (`node --test` dispatch-profile, package, plugin-install, config-runtime): 219 tests, 208 pass, 4 fail, 7 skipped.
  - The package test fails outside npm by design ("Run package tests through npm test"). `npm run test:package` passes 2/2.
  - AC-01 was the count, now fixed.
  - AC-06 and M-1 compare two builds of the live checkout while B was editing plugin/.
  - After the fix, the plugin-install file alone gave 69 pass and 1 fail (M-1). Rerunning AC-01, AC-06 and M-1 in isolation: 5/5 pass.
  - dispatch-profile and config-runtime: no failures.
- **`installedProfiles` byte-identity**, using a scratch comparison against the old parser:
  - identical for `plugin/agents`;
  - identical for edge cases: quoted values, BOM with CRLF, missing or unclosed frontmatter, duplicate keys, a block-scalar description, a non-integer `maxTurns`;
  - identical for a missing directory.
- **Scratch end-to-end run** on a configured v2 project with the actual runtime: ranking, `no-tags`, `--agent` output carrying the definition and its hash, `usage.agent`, a blocked agent without `maxTurns`, and `agent.definition-missing` all work.
- **Resume, with fake dependencies:** resume evaluates the anchor's agent definition and returns `resume`, with no false `replacement-required`. A differing `--agent` gives `usage.agent-anchor`.
- **Hook isolation and static guards** (`tests/verification.test.mjs`): 5/5 pass.
- **W-tests' `routing-skills` and `routing-agents`:** 23/29 pass.
  - 5 failures are recorder refusals ("Invalid audit record fields"), because the recorder does not yet accept `agent` and `skills`. These wait for A2.
  - The 6th is the AC4 conflict described below.

## For others
- **B:** `tests/plugin.test.mjs:65` hard-codes the runtime files and needs `'frontmatter.mjs','routing.mjs'`. Until then, "artifact identity ignores checkout CRLF differences…" fails.
- **W-tests / coordinator:** the AC4 test (`routing-agents.test.mjs:74`) expects `first.diagnostics` to be `[]`. The fixture's `android-ui` has `maxTurns: 60`, below the implementer cap of 80, so the candidate correctly carries the `max_turns.installed-lower` warning. The options are a fixture that matches the cap, or a coordinator decision that candidate diagnostics hold errors only.
- **W-tests:** the new test files also need to be added to the `npm test` list in `package.json`, which is not mine to edit.
- **A2:**
  - Routing reads `workerState().workers[id]` fields `agent`, `skills`, `agent_from` and `skills_from` when present, and otherwise `anchor.agent` and `anchor.skills`.
  - dispatch-profile reads `anchor.agent`; absent means built-in.
  - The recorder's evidence for a project agent must match `profile_evidence.installed = {model, effort, max_turns, definition, definition_sha256}`.
  - With a project agent, dispatch-profile's `agent_type` is the agent name, but the record's `role` must stay `kordrun:<role>`. Harnesses that record `role: out.agent_type` would break.
  - `routing.repositoryDeps(root, git)` is ready for `plugin-runtime.mjs`.

## Limitations
`recorded` and `drift` have been checked only with empty records, until A2 lands. Nothing was tested live, and `npm run check` was not run.
