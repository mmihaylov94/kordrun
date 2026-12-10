A2 is implemented but not fully green. I ran your A2 scoped command plus `tests/routing-agents.test.mjs` and `tests/routing-skills.test.mjs`: **254 tests, 250 pass, 4 fail**. I believe all four failures are on the test or docs side, in files I don't own, so I did not bend the runtime to make them pass. Nothing is committed, and I did not run `npm run check`.

## Changes

### `tools/workflow/task-record.mjs`
- **New fields.**
  - Dispatch `agent` (project or builtin) and `skills`; result `reported_application`. Shapes and limits follow §3.4.
  - A replacement missing its reason now gets a distinct message.
  - `profile_evidence.installed` may carry `definition` and `definition_sha256`.
- **Replay.** Each anchor now carries `agent` and `skills`. A resume inherits them, and `workerState` gains `agent`, `skills`, `agent_from` and `skills_from`. `reported_application` must name only the dispatch's effective skills. New export: `dispatchRouting(records)`.
- **New-event rules.**
  - A resume may only omit `agent`/`skills` or restate them exactly.
  - A new dispatch or replacement with a project agent or skills needs the `repository` dependency and a configured task.
  - A project agent must be declared for the role, use declared tags with at least one overlap, and have a definition whose status is ok and whose hash matches.
  - A skill must be eligible: not manual-only (refused with the manual-only message), hash matching, and its path present in the prompt.
  - Fail-closed text is exported as `ROUTING_REPOSITORY_REQUIRED`.
  - A replacement that changes the agent needs the generated reason verbatim.
- **Views.**
  - Ledger agent/skills details, including "inherited from Dxxx", and `applied … (worker-reported)`.
  - The status table gains an `Agent` column only when some dispatch carries `agent`.

### `tools/workflow/dispatch-profile.mjs` (decision 004 item 3)
- New exports: `agentChangeReason(anchorId, from, to)` and `anchorInstalled(anchor)`.
- `--agent kordrun:<role>` selects the built-in agent.
- A differing `--agent` on an anchored worker gives `replacement-required`, with the generated reason and fresh values for the new agent.
- Without `--agent`, a worker keeps its anchor's agent.
- A specialist resume is evaluated against the anchor's recorded definition.
- `usage.agent-anchor` is retired; an undeclared agent still gives `usage.agent`.

### `tools/workflow/plugin-runtime.mjs`
- `record` passes `routing.repositoryDeps(root, git)`.
- captureHook maps a specialist declared in exactly one role to that role's configured model and effort.
- In a configured task, any other non-`kordrun:` agent type gets null for both.

### `tools/workflow/audit-report.mjs`
- New export: `routingSection(...)`, stored as `report.routing`.
- Adds an "Agent routing and skills" table to the markdown report, comparing the recorded agent with the hook's observed agent types (`agent_match`).
- Both appear only when something was routed.

### `tools/workflow/routing.mjs`
No A2 change was needed.

## Test edits and why

- **`tests/plugin.test.mjs:65`.** Added `frontmatter.mjs` and `routing.mjs` to the runtime files that must be in the CRLF source copy, because A1 added them as runtime files.
- **`tests/historical-resume.test.mjs`.** Added a `resumeOnce` helper and rewrote HR-02, HR-03 and HR-04 per decision 003 item 5.
  - The first resume appends exactly one config-resolution with `changed_sources: ["shared"]`, and a second resume is unchanged.
  - HR-03 also checks that dispatch-profile exits 3 `config-changed-unresolved` before resume.
  - Record counts and sequences are adjusted. The `tests/fixtures/historical-resume/` fixture is untouched.
- **`tests/profile-report.test.mjs`.** The D005 test-writer telemetry fixture now uses `medium` instead of `high`, with a comment: the prescribed value is now the shared default `medium` (decision 003). This fixes the :263 and :364 failures, and both assertions are unchanged.
- **No edits needed** in profile-record, batch-record, route-record, dispatch-profile or agent-audit.

## The four failures (not edited; need a decision)

1. **`tests/routing-agents.test.mjs:215` (AC5).** The test expects `--agent kordrun:implementer` on a *new* implementer worker to be rejected with `usage.agent`. Decision 004 item 3 makes `kordrun:<role>` the explicit built-in, so I accept it on new workers too, and the test at :290 requires it to be accepted.
   - I believe the list item at :217 predates decision 004.
   - Rejecting it only for new workers would be inconsistent.
2. **`tests/routing-agents.test.mjs:309-310` (AC5).** The test expects an agent swap to `no-maxturns` (no `maxTurns`) to return `replacement-required` with exit 0 ("usable or not"). The runtime returns `blocked` (exit 1, `max_turns.unverifiable`).
   - For the built-in agent, blocked already takes precedence over replacement.
   - A replacement with nothing usable to send would be refused later by the recorder.
   - The fixture has no second usable implementer specialist, so the test should either add one or expect blocked.
   - Every other assertion in that test passes, including the built-in swap.
3. **`tests/routing-record.test.mjs:404` (AC17).** The test takes `readEvents(...).slice(before)[0]` as the newest hook event. Event files have random UUID names, so the order is not guaranteed, and the test sometimes reads the earlier android-ui or built-in event (`haiku`/`max`).
   - It passes on a scratch copy that selects the event by `agent_id`.
   - This is a flaky test.
4. **`tests/test-writer-routing.test.mjs:105` (AC10).** `plugin/docs/WORKFLOW.md` does not contain "scoped test command". That file is B's docs.

**Docs for B.** `plugin/docs/WORKFLOW.md:243-246` still says the old resume behavior ("must equal the anchor's agent (exit 2 `usage.agent-anchor`)"). Item 3 superseded that.

## Departures from the plan

- **Replacement inheritance.** A replacement that omits `agent` or `skills` inherits the worker's current values. Plan M2 said absent meant built-in/none. I chose inheritance to match the W-tests AC6 test and item 3, where dispatch-profile without `--agent` keeps the anchor's agent.
- **Specialist resume.** The resume is evaluated against the anchor's recorded definition, both in dispatch-profile and in the recorder, without repository checks. Definition drift is advisory only.
- **Inherited project agent with a changed definition.** A replacement that inherits a project agent whose definition has since changed must restate `agent` with the current hash.
- **Hook.** In a configured task, any non-`kordrun:` agent type that is not a single-role specialist now gets null configured values.

## Limitations

- Everything is fixture-tested only; there was no live Dayflow or Claude run.
- Each `routing-agents` failure aborts its test at the first failing assertion. For example, the built-in swap at :315-322 passes when its logic runs on its own, but the test stops at :310 before reaching it.

Full run output: `C:\Users\mmiha\AppData\Local\Temp\claude\s\124237232682\scratchpad\final.txt`.
