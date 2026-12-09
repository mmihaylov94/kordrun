**Gate decision: closed.** Every accepted finding is fixed in the files themselves, not just in the reports. The fixes introduce no new defect I could find, and `npm run check` passed on this snapshot. Two small wording items remain; neither blocks the gate.

The check on 829077f9 exited 0: 2063 tests, 2011 pass, 0 fail, 52 skipped (evidence/004-check-s2.md:26-34). The fingerprint was unchanged after the run (:9-10). The replay ran in that check; its output is evidence/005.

## Accepted findings, checked in the files
- **M1 (replay attribution):** done.
  - The header comment (`tests/routing-replay.test.mjs:6-12`) and the printed header (:55-62) state three things:
    - the after side forces the lightweight route on every scope;
    - check runs become `verify run`, from PR #15;
    - the before executions are a re-enactment determined by the fixture.
  - Both conclude that the differences are not gains of this task alone. `evidence/005-routing-replay.md:9-15` carries the same text.
- **m1 (early return):** correct. `task-record.mjs:905` returns early only for `new` or `resume` events that carry neither field.
  - A new event without fields already meant built-in and no skills.
  - A resume without fields had nothing to compare.
  - Replacements still go through inheritance and the repository checks (:920-924).
  - Behaviour is unchanged; the only effect is that the replay is skipped.
- **m2 (git pathspecs):** done in three places.
  - Both git calls now pass `--literal-pathspecs` (`routing.mjs:37-38`). The `git` helper hands its arguments straight to `execFileSync` (`start-task.mjs:12-13`), so the option lands correctly as a global option.
  - Skill directories whose names are not IDs are excluded as `name-invalid` before any read or git call (`routing.mjs:103`), and are listed rather than silently skipped (:125-127).
  - The recorder now requires ID-pattern names (`task-record.mjs:306, 339, 355`). No historical record carries `skills`, so tightening it on replay is safe.
  - The new test uses a `[tr]anslate` directory and checks both refusals (`routing-skills.test.mjs:316-334`).
- **m3 (undeclared anchored specialist):** done.
  - Only the anchor's own agent can reach the undeclared branch; any other undeclared agent still gets exit 2 `usage.agent` (`dispatch-profile.mjs:276-280`).
  - The branch returns `blocked` with `agent.not-declared` first (:301-305).
  - `--agent kordrun:<role>` still gives `replacement-required` with the generated reason.
  - The test covers all four paths (`routing-agents.test.mjs:380-409`).
- **m4 (CLI help):** done in `plugin-runtime.mjs:1002-1005` and in `USAGE` at `dispatch-profile.mjs:178-180`.
- **m5 (`asBeforeDefaultsChange`):** done.
  - The effort rewrite is now limited to examples that set no test-writer effort (`config-v2.test.mjs:71-77, 95`).
  - The test asserts the example's own value (:90-91) and the effective value before mapping (:94).
- **m6 (refusal regexes):** done. They now match exact message fragments (`routing-record.test.mjs:65-106, 127, 224-227`).
- **m7 (fixture against source):** done. The test compares hashes after normalising CRLF, so it works on both platforms, and checks the record count (`routing-replay.test.mjs:77-85`).
- **m8 (empty routing key):** done (`audit-report.mjs:929`).
- **m9 (skill line):** present in all seven `plugin/agents/*.md`.
- **m10 (shard weights):** the six routing files no longer carry the 'estimated' marker. The shard summary lists estimated weights only for `kordrun-repair` and `verify-run-race` (evidence/004:22-23).

## Blockers
None.

## Major
None.

## Minor (do not block the gate)
- **n1. The docs do not mention the new m3 block.** `agent.not-declared` appears nowhere in `plugin/docs/*.md` or `docs/*.md`. `WORKFLOW.md:247-253` describes `--agent` without it. There is also an asymmetry the docs should state: the recorder still accepts a resume of an undeclared anchor (019 result, open item), so dispatch-profile is now the stricter gate.
  - **Fix:** add one sentence after `WORKFLOW.md:253`: "If the anchor's specialist is no longer declared for the role, dispatch-profile is blocked (exit 1, `agent.not-declared`); rerun it with `--agent kordrun:<role>` to replace the worker with the built-in agent."
- **n2. One attribution clause claims a rule this task did not add.** "This task's own part: the lightweight route refuses a test writer" (`routing-replay.test.mjs:11, 61`; `evidence/005:15`). Plan 002 §3.5 says that refusal was already enforced, and this task kept and documented it. Decision 006 repeats the same wording.
  - **Fix:** in the PR text and outcome report, describe this task's part as "documents and regression-tests the existing lightweight test-writer refusal; a resume reuses the recorded agent and skills (a skill change on resume is refused)".
  - Changing the test header string is optional. If you do change it, rerun only `tests/routing-replay.test.mjs`.

## What I can now close from my earlier "Unverified" list
- **`npm run check`:** closed (exit 0).
- **Git glob behaviour:** moot now that names must be IDs and pathspecs are literal; the glob test passed in the check.
- **Packaging:** both modules are in the runtime list, and the packaging tests passed. I still have not read the `package.json` `files` list.

## Still unverified
- The edited existing tests (config-loader, validator-profiles, profile-report, plugin, plugin-install) pass, but I have not read them line by line for weakened assertions.
- I reviewed only parts of the docs: `WORKFLOW.md:212, 244-257` and `VALIDATION_CASES.md:443`. Patches 1-4 elsewhere were not re-read.
- Hosted CI on the final head is still to come.
