I found no blockers in what I checked, but the gate stays open. I had no shell, so I could not run `git diff origin/main` or any tests. I reviewed the working-tree files directly, the worker reports, and grep results for packaging. The `npm run check` result is still pending, and the gate needs it.

## Blockers
None found so far.

## Major

**M1 — The replay's "after" side changes the route as well as the rules, and nothing in the header or evidence says so (request item 4).**
- `enter()` (`tests/routing-replay.test.mjs:173`) records a lightweight route for every scope. That includes PR #16's main scope, which used planner ×3, plan-critic ×2 and docs-updater ×1. Lines 267-271 then refuse those dispatches and drop them.
- Check-running dispatches become `verify run` calls, which PR #15 delivered.
- So most of 53→40 dispatches and 14→12 executions (agents/015 result, lines 52-114) comes from PR #16's lightweight route and PR #15's verification reuse, not from this PR.
- The "before" executions are a re-enactment. The test runs a two-command fake script once per check-runner item (:94-101), so the count is always 7×2 = 14. PR #16 never ran that.
- The printed header (:318) says "structural what-if, not a benchmark", but does not say any of this.

Fix:
- Add to the printed header (:318-319) and to `evidence/NNN-routing-replay.md`: "after forces the lightweight route on every scope (PR #16's main scope used the full route); check runs become `verify run` (PR #15); 'before' executions are a fixture-determined re-enactment".
- The PR text and the outcome report must not present 53→40 or 14→12 as gains from this PR.

## Minor

**m1 — Every dispatch now pays one or two extra full replays, and batches get quadratically slower.**
`enforceRouting` (`tools/workflow/task-record.mjs:901-907`) calls `workerState(records)` for every dispatch. This includes unconfigured tasks without the new fields, which previously did no extra replay. In a batch, each event replays the accumulated records.
Fix: return early when the event has neither `agent` nor `skills` and its mode is `new` or `resume`. Only a replacement can inherit a project agent or skills that then need checking.

**m2 — Skill names are passed unescaped as git pathspecs, so glob characters are interpreted.**
`routing.mjs:20` (`SEGMENT`) and `task-record.mjs:305` (`SKILL_NAME`) allow `*`, `?` and `[`. The resulting path is passed to `git status --porcelain=v1 -- <path>` (`routing.mjs:34`), and git treats those characters as globs. A committed skill directory named `*` could then take its tracked or modified status from other skills' files. This needs a committed oddly named directory, which Windows cannot hold.
Fix: run git with `--literal-pathspecs` (or `GIT_LITERAL_PATHSPECS=1`), or restrict skill names to `ID_PATTERN` as agent names already are.
Unverified: actual git behavior was not tested.

**m3 — dispatch-profile can return a replacement that the recorder will refuse.**
When a specialist is no longer declared but is still the worker's anchor, `dispatch-profile.mjs:262` skips the declaration check. If a replacement is required, it calls `live()` and returns `replacement-required` with the undeclared specialist. The recorder then refuses that dispatch (`task-record.mjs:927-928`).
Fix: in that case return `blocked`, with an `agent.not-declared` diagnostic pointing to `--agent kordrun:<role>`, and add a test.
Unverified: traced by reading only.

**m4 — The CLI help still describes the old `--agent` rule.**
`plugin-runtime.mjs:1002-1004` and the `USAGE` string at `dispatch-profile.mjs:178` say `--agent` is for a new worker only and that a resumed worker keeps its agent. Neither mentions `--agent kordrun:<role>` or the `replacement-required` path for an anchored worker (decision 004 item 3). Decision 005's queued corrections cover WORKFLOW.md but not this text.
Fix: update both strings.

**m5 — The `asBeforeDefaultsChange` mapping is broad enough to hide a Dayflow-override regression.**
`tests/config-v2.test.mjs:70-81` rewrites every `test-writer` object with `effort: 'medium'` to `'high'`, anywhere in the result. That includes the Dayflow example, which states `high` explicitly (`dayflow.example.json:131`). If the loader started dropping that override, AC1 would still pass. DE-02 (`tests/dayflow-equality.test.mjs:69-87`) still catches it.
Fix: before mapping, assert that Dayflow's effective test-writer effort is `high`. Then apply the effort rewrite only to the hypothetical example, or only to nodes without a project value.

**m6 — Many refusal tests do not show which rule fired.**
For example, `tests/routing-record.test.mjs:65, 69-72, 76, 84, 103-106` use patterns such as `/agent|source/i` and `/agent|anchor|tag|retain|differ/i`. "agent" appears in almost every refusal message, so these tests prove "refused, audit untouched" but not which rule refused. In the two cases I traced (:69 hash mismatch, :103 tag change on resume), no other rule would refuse, so the behavior is still proven there.
Fix: match specific message fragments, such as `/definition hash differs/`, `/A resume inherits agent/`, `/not a specialist declared for implementer/` and `/recorded only for configured tasks/`.

**m7 — The replay fixture is never checked against the real PR #16 records.**
`tests/routing-replay.test.mjs:58` checks only the format of each `file_sha256` in `source.json`. Nothing compares them with `docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/records/*`, so the fixture could drift unnoticed.
Fix: when that directory exists, compare each hash with the actual file.

**m8 — A follow-up round can get an empty `routing` key in the report.**
`audit-report.mjs:771-773` computes `carries` over all records, but the rows are filtered by round. `:928-929` then tests `if (routing)`, and an empty array passes that test, so `agents.json` gains `routing: []` for that round.
Fix: test `if (routing?.length)`.

**m9 — Only four agent definitions tell the worker how to handle skills.**
The skill-reading line exists only in implementer, test-writer, code-reviewer and docs-updater (`plugin/agents/*.md:14/18`). The recorder accepts `skills` on any `kordrun:` role, so a bug investigator given a skill has no instruction to read it or to report back.
Fix: add the same line to bug-investigator.md (and planner/plan-critic), or document which roles receive skills.

**m10 — The shard weights for four new test files are probably too low.**
`scripts/test-shards.mjs:39,48,55` keep estimated weights of 40, 60, 90 and 30 s for routing-skills, routing-agents, routing-record and test-writer-routing. W-tests' own runs under load summed to 146, 262, 339 and 117 s (agents/015 result, lines 37-46). This can unbalance the Windows shards.
Fix: measure each file alone, or update the weights after the first CI run.

## Verified sound

- **Hook path.** No new modules load on it. `routing.mjs` loads only outside the hook (`plugin-runtime.mjs:19-22`). `frontmatter.mjs` is reached only through `project-context` (also gated) and `routing`. `task-record.mjs:10` and `audit-report.mjs:10` only add named imports from modules they already import.
- **Stored shape.** The new keys appear only when present (`task-record.mjs:409-422`), and AC14 pins the key order (`routing-record.test.mjs:386-400`).
- **New-event rules.** They run only in `newRecord` (`:1299-1306`). Replay gains only the `reported_application` membership check (`:617-622`), which old records cannot trigger.
- **Fail-closed path.** Works (`:920-921, :957`). The legacy CLI passes no repository (`:1869-1872`). The library, batch and legacy-CLI paths are tested, and the audit is untouched in each (`routing-record.test.mjs:179-202`).
- **Resume and replacement.** A resume's restatements must be equal (`:908-915`). Inheritance holds on resume and on replacement (`:595-601, :891-892, :918`).
- **Agent-change reason.** Checked verbatim (`:990-1005`) and consistent with `dispatch-profile.mjs:204-206, 270, 302`.
- **Historical byte-identity.** Both PR #16 and the historical-resume fixture are re-rendered and compared byte for byte (`routing-record.test.mjs:312-329`).
- **Report gating.** The routing section appears only when routing fields exist (`audit-report.mjs:771-773, 927-929`).
- **File reading.** `readText` accepts only a regular file (lstat), at most 256 KiB, strict UTF-8 (`routing.mjs:44-51`). Agent names are limited to the ID pattern, and git paths come after `--`.
- **Edited existing tests, not weakened.** HR-02..04 now assert concrete behavior: exactly one appended resolution with `['shared']`, exit 3 before it, then unchanged (`tests/historical-resume.test.mjs:51-113`). DE-02 asserts the explicit equalities plus exactly one deviation.
- **Packaging and registration.** `frontmatter.mjs` and `routing.mjs` are in `scripts/plugin-package.mjs:15`. All six new test files are registered in `package.json:34` and in `scripts/test-shards.mjs`.

## Unverified

- The `npm run check` result (pending).
- An actual diff against `origin/main` (no shell).
- The `files` list in `package.json`.
- Edits to existing tests that I did not read directly: config-loader, validator-profiles, profile-report, plugin and plugin-install. For these I relied on the worker reports.
- The bodies of routing-agents, routing-skills and test-writer-routing (I read titles only).
- The `installedProfiles` byte-identity switch, `capture-routing-replay.mjs` and the fixture contents.
- Docs outside the WORKFLOW.md sections and agent files cited above: USER_WORKFLOWS, AUDIT.md in full, contract §17, CONFIG_LOADER, VALIDATION_CASES, README, AGENTS.md and CLAUDE.md.
