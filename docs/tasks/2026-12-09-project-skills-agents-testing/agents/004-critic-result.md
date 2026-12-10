Critique complete from code read before the turn limit. One blocker, nine majors; five claims verified; unverified items listed.

## Blocker

**B1 — Plan §3.1 loader rules for specialists are not implementable as written, and A's slice depends on them.**
- `versionTwoRules` (config-loader.mjs:775-850) is pure document validation; it never touches files or git.
- The loader's git allowlist is exactly four commands (config-loader.mjs:133-145: `rev-parse --show-toplevel`, `check-ref-format`, `check-ignore --quiet --no-index -- */kordrun-probe`, `symbolic-ref`). There is no tracked-file query, and tests pin the allowlist (tests/config-loader.test.mjs, config-contract.test.mjs, config-fixtures.mjs, plugin-install.test.mjs). So `specialists.definition-missing` ("not tracked") and `specialists.definition-name` (frontmatter) cannot live there.
- Putting `definition_sha256` in the resolution (plan line 66) goes stale. A new resolution is appended only when the project file, shared defaults or task overrides change (project-context.mjs:352-358, plugin-runtime.mjs:505-511), and dispatch-profile.mjs:200 uses the same comparison for `changed-unresolved`. An edit to `.claude/agents/<name>.md` mid-task would leave a stale hash that nothing re-resolves: the specialist is either permanently blocked until kordrun.config.json changes, or the hash is meaningless.
- **Correction:**
  - The loader keeps document-only rules: shape, `duplicate-agent`, `independence`, kordrun prefix. `effective.agents.specialists` holds declared values only, with no hash.
  - Definition existence, tracked-in-HEAD, name and hash checks run in the runtime at routing, dispatch-profile and record time. Use the existing `git` helper the way `detectConfig` does (project-context.mjs:26-36).
  - Record the hash only in the dispatch `agent` field and in `profile_evidence.installed`.
  - Settle this before the slices start; A builds against the shape (plan line 236).

## Major

**M1 — Resuming a specialist worker re-evaluates against the built-in definition.**
- `workerState` and the stored anchor (task-record.mjs:519-520, 681-695) carry no agent.
- dispatch-profile resume evaluates `installedProfiles[role]` (dispatch-profile.mjs:217-218), and so does enforceProfile (task-record.mjs:802-803).
- If the specialist's maxTurns differs from the built-in's, evaluateProfile yields a false "profile changed… installed maxTurns" replacement-required (dispatch-profile.mjs:150-156).
- **Correction:** carry `agent` and `skills` in the anchor and in workerState. Resume and replacement evaluation take the definition from the anchor's agent without needing `--agent`. `--agent` on a resume must equal the anchor, otherwise exit 2.

**M2 — "Absent" has inconsistent meaning for agent vs skills.**
- §3.4 says absent `agent` = built-in, absent `skills` on resume = inherited, and a resume must retain its agent. A specialist resume that omits `agent` therefore reads as a switch to built-in: it is refused, or the ledger misattributes it.
- **Correction:** one rule for both fields.
  - On new or replacement dispatches, absent = built-in and no skills.
  - On resume, absent = inherited from the anchor; a present value must equal the anchor.
  - Render "inherited from Dxxx" for both, and test it.

**M3 — Audit attribution: U2 is already answered, and a side effect is missed.**
- The hook already captures agent type: agent-audit.mjs:102 (`subagent_type`) and :117 (`agent_type`); audit-report.mjs:137 collects `agent_types` per runtime row.
- captureHook fills the role's recorded profile only for `kordrun:` types (plugin-runtime.mjs:592-606). For a specialist, the hook's configured model and effort come from the specialist's own frontmatter (agent-audit.mjs:68-78, 123), which is wrong under Q2. The "hook configured values reflect the resolution at hook time" note (audit-report.mjs:714-715) will then fire for every specialist whose frontmatter differs.
- **Correction:**
  - Fill the routing rows' observed agent type from the existing runtime-ID join and its attribution rules (audit-report.mjs:665-679); shared rows are unknown.
  - Compare recorded agent name vs observed `agent_types`: match, differs or unknown.
  - Either map a declared specialist to its dispatch role's recorded profile in captureHook, or document and test the note.
  - Put plugin-runtime.mjs capture in A's slice.

**M4 — The replay reads live audit data that the fingerprint excludes.**
- The plan has the test read `docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/records` directly. The fingerprint excludes the tasks root (plugin-runtime.mjs:639-643), so "already verified" can hold while the test's input changes.
- Any later follow-up on the PR #16 task breaks the fixed counts.
- **Correction:** generate a committed fixture (`tests/fixtures/routing-replay/`) containing the derived work items plus the source record hashes. The test reads only the fixture.

**M5 — The replay largely restates its encoded policy.**
- Both the "before" and "after" scripts are author-written. The only real measurement is "already-verified with 0 executions", which already shipped in PR #15.
- PR #16 was unconfigured, so the Sonnet/medium change and tokens cannot appear in the counts.
- **Correction:**
  - Derive the "after" dispatches from runtime decisions: `runtime routing`, dispatch-profile resume/replacement decisions, and the recorder refusing a lightweight test writer.
  - Assert recorder refusals for the "before" pattern where the new rules forbid it.
  - Label the output a structural what-if.

**M6 — Record-time skill hash checks are brittle.**
- Batch retries revalidate the remaining events (task-record.mjs:1159-1166).
- A copywriting task may edit its own SKILL.md; a resume that restates skills would then be refused.
- `newRecord` receives only `{installedProfiles, workflow, fixedTime}` (task-record.mjs:1081), and the legacy `main` CLI (:1654) has no repository access.
- **Correction:**
  - Check eligibility and hashes on new and replacement dispatches only; a resume inherits.
  - Flag drift in `routing.recorded` instead of refusing.
  - Fail closed without deps, like task-record.mjs:793.

**M7 — Inconsistent eligibility between skills and specialists.**
- Skills only need to be "not Git-ignored" (plan line 90); specialists must be "tracked" (line 61). An untracked, uncommitted skill could steer what is recorded.
- **Correction:** require tracked-in-HEAD and unmodified for both (the `requireCommitted` pattern, project-context.mjs:26-36).

**M8 — Older runtimes reject new-field records.**
- Stored events are checked against fixed key lists: `keys` (task-record.mjs:44-48), dispatch list :326, result list :345, normalize :602.
- One `agent`, `skills` or `reported_application` record makes an old runtime fail verification for the whole task: resume, report, dispatch-profile (task-invalid) and hook profile lookup.
- **Correction:** document this failure mode next to the minimum runtime, and add a test that records without the new fields keep their exact stored shape.

**M9 — Slice ownership and size.**
- A (routing.mjs, most of task-record.mjs, dispatch-profile, plugin-runtime, audit-report, packaging, shards) is too large for one run; planner and critic both hit turn limits on less.
- Nobody owns the existing tests that A's view and recorder changes break (profile-record, batch-record).
- **Correction:**
  - Run A as two sequential dispatches of the same worker with a checkpoint: first routing, dispatch-profile and the runtime command; then recorder, views and report.
  - Give A the existing-test fixes its changes cause, listed explicitly.
  - Move shard assignment to W-tests, or freeze the file names.
  - Decide whether B or the docs drafter writes the docs (plan lines 240 and 255 conflict).

## Minor

- **m1 — Third frontmatter parser.** Parsers already exist at project-context.mjs:362-373 and agent-audit.mjs:76-77. Specialist `max_turns`/`max_turns_raw` must parse exactly as installedProfiles does (project-context.mjs:383-385), or dispatch-profile and the recorder diverge. Share one parser with no local imports.
- **m2 — Replacement reason.** A replacement that changes maxTurns requires the generated reason verbatim (task-record.mjs:808-819). "A replacement may change agent… with its reason" should say so, and a test should cover it.
- **m3 — Batches.** Add one test recording a batch that contains `agent`/`skills`, plus a retry. The batch hash covers the whole event (task-record.mjs:1134), which satisfies "existing handoff and result batches".
- **m4 — "Path and purpose only" is unenforced.** A cheap check: the recorder already reads the prompt file (task-record.mjs:416-430) and could confirm each selected skill's path appears in it. Otherwise state plainly that it is not enforced.
- **m5 — Discovery scope.** Only root `.claude/skills` is scanned, while Claude Code also discovers nested and plugin skills. State this in USER_WORKFLOWS.

## Verified claims (hold)

- The schema supports `anyOf`/`required` (v2 schema lines 122, 231, 241).
- A specialist keeps role `kordrun:<role>`, so the lightweight identity limits (task-record.mjs:774-777) and the implementer cap (:821, :845-849) apply unchanged.
- Unconfigured tasks skip enforceProfile (:786-789).
- Views change only when fields are present, matching the existing conditional pattern (:965-972, :992-1020).
- Q2 maps onto the existing `fresh()` max_turns rules (dispatch-profile.mjs:70-87): missing or higher blocks, lower warns.

## Unverified

- Whether any test or fixture pins the shared-defaults hash. Editing config-defaults.v1.json changes it for every configured task (project-context.mjs:355-356), so B should grep for the hash and `shared_defaults`, not only `effort: high`.
- Whether tests/fixtures/historical-resume re-resolves against current defaults.
- Not read: config-defaults.v1.json, plugin/agents/test-writer.md, the scripts/plugin-package.mjs `runtimeFiles`, the scripts/test-shards.mjs structure (or any all-files-assigned test), the package.json files list, validate.mjs, and the 36-dispatch count.

Files cited: C:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs, project-context.mjs, plugin-runtime.mjs, task-record.mjs, dispatch-profile.mjs, agent-audit.mjs, audit-report.mjs, C:\Users\mmiha\Programming\kordrun\docs\workflow-config\project-config.v2.schema.json.
