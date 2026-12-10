All docs work is finished except the shared test-writer default change, which is blocked: I applied it, found it breaks checks outside my ownership, and reverted it. Scoped tests: 465 pass, 1 fail, 5 skipped. The single failure comes from A1's new runtime file, not from my change. Nothing is committed.

## BLOCKER: test-writer default (Sonnet/medium)

I applied `effort: medium` in `config-defaults.v1.json` and `plugin/agents/test-writer.md`, ran the checks, and reverted both lines to `high`. The change cannot be completed inside my ownership, for these reasons:

- **`npm run validate` (part of `npm run check`) fails.**
  - `validate.mjs` checks the inactive `templates/dayflow/.claude/agents/dayflow-test-writer.md` (effort high) against the shared defaults, because this repo has no `kordrun.config.json`.
  - Output: `.claude/agents/dayflow-test-writer.md: model/effort profile invalid`, exit 1. The path is relative to `templates/dayflow`.
  - The plan did not foresee this.
- **`tests/dayflow-equality.test.mjs` DE-02 fails (unowned).** It requires these to be equal: Dayflow example profiles = shared defaults = plugin definitions = templates = validator table. The example sets test-writer to high.
- **`tests/validator-profiles.test.mjs` VP-01–03 and VP-05–08 fail** on the same template mismatch. The file is mine, but VP-03 checks the real `npm run validate` output, so a test edit cannot fix it.
- **`tests/historical-resume.test.mjs` HR-02–04 fail** (A2's file). The fixture is unedited. `tests/fixtures/README.md` and `VALIDATION_CASES.md` §18 call this failure "the signal to decide whether the change must stay compatible with tasks recorded earlier".
- **Expected and fixable in my files:** config-loader O-03, V-01 and V-02, and the config-v2 AC1 golden hashes (`V1_GOLDEN`) of v1 resolutions.

**Decision needed from the coordinator:**
1. Approve `effort: medium` in the inactive Dayflow import: `templates/dayflow/.claude/agents/dayflow-test-writer.md` and the test-writer profile in `dayflow.example.json`, both covered by DE-02. The alternative is redesigning what `validate.mjs` checks.
2. Accept that HR-02 sees a one-time shared-defaults change. Plan Q3 already accepted that cost; A2 would edit the test.

After approval, the change is two effort lines, my test updates (O-03, V-01, V-02, AC1 hashes, VP-*), and one wording edit each in `plugin/agents/test-writer.md`, the WORKFLOW.md "Dedicated test writer" section and the USER_WORKFLOWS.md "Test writer" paragraph. The docs currently avoid naming the level.

## Shared-defaults search (AC19), verbatim

Current file hash (loader `sourceHash`, equal to the raw sha256): `16f0421ae139b606425244fa916662d53d44ddfda6b9f691481bea86e2e65bde`. Package version `0.3.0-dev.0`.

(a) The hash across `tests/**` and `tools/workflow/*.test.mjs`:
```
tests/fixtures/historical-resume/2026-12-06-historical/config/001-resolution.json:14:      "sha256": "16f0421ae139b606425244fa916662d53d44ddfda6b9f691481bea86e2e65bde"
tests/fixtures/historical-resume/2026-12-06-historical/config/001-resolution.json:21:        "sha256": "16f0421ae139b606425244fa916662d53d44ddfda6b9f691481bea86e2e65bde"
```
Repo-wide, the prefix `16f0421a` also appears in `.kordrun/*manifest*.json`, `dist/claude-plugin/*/kordrun-install.json` and many `docs/tasks/*/evidence/*content*.json`. These are historical content manifests that hash the file; none is a test assertion.

(b) The `shared:` label:
```
tests/config-fixtures.mjs:16:export const SHARED_LABEL = 'shared:' + PACKAGE_VERSION;
tests/config-loader.test.mjs:271:  assert.equal(result.resolution.shared_defaults.label, 'shared:9.9.9-copy');
tests/config-runtime.test.mjs:1269-1287: label 'shared:9.9.9' (synthetic)
tests/fixtures/README.md:36: (describes the label as informational)
tests/package.test.mjs:123: label: 'shared:' + pkg.version
tests/verification-route.test.mjs:163: shared_label: 'shared:x'
tests/fixtures/historical-resume/.../001-resolution.json:12,19: "label": "shared:0.1.0-dev.0"
```

(c) The `shared_defaults` key:
- config-loader.test.mjs: lines 271, 1191–1198 (1195 recomputes the hash from the live file) and 2081 (key list).
- config-runtime.test.mjs: lines 167, 1035 (recomputed live), 1270 and 1317.
- package.test.mjs line 114, verification-fixtures.mjs lines 129–130, and the historical-resume fixture line 10.
- Only the historical-resume fixture pins the literal hash.

(d) `effort.{0,6}high` near `test-writer`:
```
tests/config-loader.test.mjs:1182,1183,2165: { model: 'sonnet', effort: 'high', max_turns: 40 }
tests/dispatch-profile.test.mjs:224: write('test-writer', 'model: sonnet\neffort: high\nmaxTurns: many')
tests/profile-report.test.mjs:127, 304: requested_effort 'high' (telemetry fixtures)
docs/workflow-config/examples/dayflow.example.json:131: "test-writer": { "model": "sonnet", "effort": "high", "max_turns": 60 }
tests/step5-fixtures.mjs:103: ['test-writer', 'sonnet', 'high', 60]  (legacy dayflow- definitions)
```

(e) Historical-resume re-resolution: **yes**. HR-02 resumes against the current defaults and asserts `configuration.status === 'unchanged'` with nothing recorded. With medium it fails, and HR-03/04 fail with it.

(f) `tools/workflow/validate.mjs` pins no effort itself. Without a root config it reads `config-defaults.v1.json` (line 21) and compares each agent's frontmatter (line 60). By default `npm run validate` checks `templates/dayflow/.claude/agents/dayflow-*`, which is the blocker above.

## Files changed

- **`tools/workflow/config-loader.mjs`**
  - New `specialistRules`, called from `versionTwoRules`. Document-only: no new git or filesystem access.
  - Diagnostic codes: `specialists.duplicate-agent`, `specialists.kordrun-prefix`, `specialists.independence`.
  - Deviation: a fourth code, `specialists.too-many-tags`, because the schema validator has no `maxItems` and cannot enforce the 1–8 tag limit.
  - `effective.agents.specialists` is `{agent, roles, tags, description|null}`, has no hash, and is present only when declared.
- **`docs/workflow-config/project-config.v2.schema.json`**
  - `agents` is now `anyOf` (`profiles` or `specialists`), plus a closed `$defs/specialist`.
  - Side effect: a v2 `agents: {}` now reports `schema.any-of-required /agents` instead of `schema.required /agents/profiles`. No existing test depended on the old message.
  - Task overrides on `/agents/specialists` are refused as `forbidden-field`.
- **Agent definitions**
  - `plugin/agents/test-writer.md`: lightweight feature tests stay with the implementer; four-part handoff; same-worker repairs; verification reuse; overrides; a line on listed skills. Effort is still `high` because of the blocker.
  - `implementer.md`, `code-reviewer.md`, `docs-updater.md`: one line each on reading listed skills on demand and reporting per skill.
- **`plugin/docs/WORKFLOW.md`**: new sections "Project skills and specialist agents" and "Dedicated test writer", plus lines in the lightweight-feature and bug workflows.
- **`plugin/docs/AUDIT.md`**: new section on the `agent`, `skills` and `reported_application` fields (absent rule, recorder rules, views, report, hook) and a minimum-runtime paragraph.
- **`plugin/skills/{task,bug,follow-up,test}/SKILL.md`**: one sentence each.
- **Docs**
  - `docs/WORKFLOW_CONFIG_CONTRACT.md`: new §17.
  - `docs/CONFIG_LOADER.md`: the diagnostic codes, the output, and the `routing` and `dispatch-profile --agent` consumers.
  - `docs/workflow-config/VALIDATION_CASES.md`: new §20.
  - `docs/USER_WORKFLOWS.md`: section "Project skills and specialist agents" (AC20) and a minimum-runtime paragraph.
  - `README.md`, `AGENTS.md`, `CLAUDE.md`: one consistent "fixture-tested only, no live acceptance" sentence each.

## Tests edited

None. With the default reverted, my change breaks nothing in my owned set.

## Scoped results

- The scoped command plus `tests/config-specialists.test.mjs` ran 471 tests: 465 pass, 1 fail, 5 skipped. The baseline before my edits was 459 pass, 0 fail, 5 skipped.
- `config-specialists.test.mjs`: all 7 pass.
- `node tools/workflow/validate.mjs`: passes.
- The one failure is `tests/plugin.test.mjs:61` ("artifact identity ignores checkout CRLF differences…"): `Required source tools/workflow/frontmatter.mjs is missing`. The test copies a hard-coded list of tool files that lacks A1's new `frontmatter.mjs` and `routing.mjs`. It is A1's to fix; I did not touch it.

## Docs that depend on A1/A2

- **A1, checked against its current code and consistent:**
  - `runtime routing` exits and output shape;
  - skill exclusion reasons;
  - every `fallback_reason`;
  - `dispatch-profile --agent` with `usage.agent` and `usage.agent-anchor`;
  - the minimum runtime: "`runtime help` lists `routing`".
- **A1, adjusted in my docs:** `vocabulary` lists the specialists declared for the role, not all tags.
- **A2, not yet built** (written to the revision 2 §3.4 shapes): recorder rules, the fail-closed message, inheritance and the absent rule, views, the report `routing` list and summary section, the hook mapping, and the older-runtime failure. I avoided quoting refusal text the plan does not fix.
- **W-tests:** VALIDATION_CASES §20 names `routing-skills`, `routing-agents`, `routing-record`, `test-writer-routing` and `routing-replay`; I confirmed only `config-specialists` exists.

## Limitations

- No new tests, because W-tests owns them.
- A pre-existing inconsistency I left alone: README and AGENTS.md say "the live Dayflow pilot is pending", while CLAUDE.md and USER_WORKFLOWS.md record one live pilot.
