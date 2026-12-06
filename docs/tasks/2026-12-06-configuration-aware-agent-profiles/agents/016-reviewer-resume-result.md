## Code review: configuration-aware agent profiles (W-reviewer, read-only)

**Verdict:** I found no blocker in the recorder, evaluator, runtime wiring or report code. There are 2 major findings: one is an open acceptance item (AC16, docs) and the other is a test that depends on the environment. There are 6 minor findings. The gate stays open until the coordinator gives me the actual `npm run check` result. I did not run any checks. I had no shell, so I reviewed the current files rather than `git diff` output.

### Major

**M1. AC16 is not met: the project docs still describe the old behaviour and contradict the code.**
These files are unmodified in this snapshot:
- `docs/CONFIG_LOADER.md:121` and `:141` still say "not applied; installed value used".
- `docs/USER_WORKFLOWS.md:126` still says "listed as not applied".
- `docs/WORKFLOW_CONFIG_CONTRACT.md:341` still says "not applied; installed value used".
- `AGENTS.md:50` still says "Configured model profiles … are not migrated".
- `CLAUDE.md:15` still says "other consumers are unmigrated".
- `docs/WORKFLOW_PLATFORM_ROADMAP.md:54` is unchanged.

The m6 worked example (the test-writer cap of 40 would be blocked) and the m9 legacy-anchor cost text are also missing from `USER_WORKFLOWS.md`. `FOLLOW_UP.md:44-46` does document the m9 cost.

Fix: the coordinator applies the docs-drafter edits per plan 006 §5 and 008 (m6, m9, m10, m2 citation wording) before delivery. This is a pending deliverable, not a code defect.

**M2. One test fails if the shell running `npm run check` sets certain Claude variables (conditional).**
- `tests/dispatch-profile.test.mjs:275` asserts `assert.deepEqual(out.diagnostics, [])`.
- The harness passes the full process environment to the runtime (`tests/runtime-fixtures.mjs:62` via `tests/config-fixtures.mjs:137` `...process.env`).
- The runtime adds environment warnings from that environment (`tools/workflow/plugin-runtime.mjs:515`).
- So if `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL` or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` is set, this assertion fails. That can happen in a Claude Code session where the user has set them. The same file already guards for this at `:711`, but `:275` does not.

Fix: delete these three variables from `env` in `createProject` (`runtime-fixtures.mjs:62-63`) or in the dispatch-profile harness. The explicit environment test at `:687-714` injects them itself, so it keeps working.

### Minor

**m1. The static guard does not enforce "no process APIs" for `dispatch-profile.mjs` (D-12, AC18).**
`tests/verification.test.mjs:923` only rejects `exec*`/`spawn*`/`fork` calls, so a future `process.env` read in the evaluator would pass. The source is clean today.
- Fix: for this file, strip comments and string literals, then reject `\bprocess\s*\.`.
- A naive regex on the raw text would trip on the string at `dispatch-profile.mjs:27` ("…the Claude process.").

**m2. The recorder does not refuse dispatches while the configuration is changed but unresolved.**
`enforceProfile` (`task-record.mjs:454-484`) recomputes against the latest recorded resolution only. A dispatch-profile output made before an unresolved config change is still accepted. Only `dispatch-profile` refuses (`dispatch-profile.mjs:200-203`). This is within the plan, but the gate relies on the coordinator rerunning the command. I did not check whether `record`'s `taskContext` catches this.
- Optional fix: have runtime `record` call `taskConfiguration` for configured tasks and reject `kordrun:` dispatches when the state is `changed-unresolved`.

**m3. The replacement `reason` is not checked against the generated reason.**
When the decision is `replacement-required`, `enforceProfile` does not compare `event.reason` with `result.reason`. The ledger at `task-record.mjs:522` then shows whatever reason the coordinator wrote. `profile_change` is enforced through the fragment, so a profile-driven cause is still captured.
- Fix (optional, the plan is ambiguous): require `event.reason === result.reason` for profile-driven and legacy-anchor replacements.

**m4. A preserved snapshot keeps its old `dispatches` section.**
The preserved return at `audit-report.mjs:715` hands back the earlier snapshot, which may now be out of date. The plan deliberately leaves that return untouched, but `plugin/docs/AUDIT.md:290-297` does not mention it.
- Fix: add one sentence to AUDIT.md.

**m5. Error precedence changed for some invalid dispatches.**
`enforceProfile` runs before the `stateFor` replay (`task-record.mjs:627-629`). A duplicate dispatch ID, or `mode: new` for an existing worker, now reports a profile or mode mismatch instead of the structural error. Active workers and role mismatches are excluded at `:467`. This only affects the message.

**m6. Frontmatter parsing does not handle YAML quoting.**
`project-context.mjs:300-326` keeps quotes and trailing comments, so `model: "claude-…"` or `maxTurns: 30 # x` leads to a mismatch or an unverifiable cap, and the role is blocked. This fails closed. The current plugin frontmatter is unquoted, and the D-14 test pins it. Accept and document, or unquote simple scalars.

### What I verified
- **Evaluator** (`tools/workflow/dispatch-profile.mjs`):
  - D-01, D-02 and D-04 behave as planned (:45-90).
  - Blocked takes precedence over reuse (:126).
  - The reuse rules mirror `task-record.mjs:287,292,295`.
  - The two legacy-anchor reasons are distinguished (:142-149).
  - The profile-change reason is generated (:151-156).
  - A resume copies the anchor's requested values (:159).
  - The environment warnings report variable names only.
  - The only import is `node:util`.
- **Recorder** (`tools/workflow/task-record.mjs`):
  - `normalize` checks shape only (:103-141, :176-180), and an absent fragment is omitted, so unconfigured stored records keep their exact shape.
  - `stateFor` checks structure only (:298-306); a legacy `profile` dispatch after a resolution stays valid.
  - The anchor never moves on a resume (:308), so resume-after-resume keeps `in_effect_from` on the original anchor.
  - Requirement and recomputation run on the new event only (:454-484, :627), with the mode/decision mapping and the fresh fragment for replacements.
  - Recording is refused without installed definitions (:463).
  - `workerState` matches the settled shape (:435-448).
  - Worker IDs use the same pattern as the recorder.
- **Runtime** (`tools/workflow/plugin-runtime.mjs`):
  - The `consumer()` deps, the dynamic import and the exit-3 precondition mapping are in place (:511-534).
  - `record` passes the running artifact's own `agents/` (:562).
  - The hook entry loads neither `ctx` nor the loader (:17-18); `dispatch-profile.mjs` is safe to load on the hook path.
  - The help text is updated.
- **Packaging:** `scripts/plugin-package.mjs:13` includes the new file, and the lists in `tests/plugin.test.mjs:44,60` and `tests/verification.test.mjs:917,936,939` match. RT-20 runs `hook`, `dispatch-profile` and `record` from a relocated artifact (`tests/config-runtime.test.mjs:1072-1111`).
- **Report** (`tools/workflow/audit-report.mjs`):
  - The section appears only when some dispatch has evidence (:602).
  - Follow-up exports filter by record sequence (:600-601).
  - Failed record verification degrades with a note, and follow-up exports still fail (:730-734).
  - The comparisons follow the stated rules (:571-592).
  - `report_id` is unaffected: single-task exports use a random snapshot ID (:478, :507), and `--all` has no section.
- **Unconfigured ledger:** the output matches ledgers produced by the base code (for example `docs/tasks/2026-12-05-config-aware-startup/agents/execution.md:10` has no profile text).
- **Portability:** frontmatter lines are split on `\r?\n`, and the task path's backslashes are normalized (`dispatch-profile.mjs:198`).
- **Protocol text** matches the code: `plugin/docs/WORKFLOW.md:111-162`, `AUDIT.md:55-71,250-252,290-297`, `FOLLOW_UP.md:41-48`, and the skills (task and bug `SKILL.md:28-29`, follow-up `SKILL.md:22-24`).
- **Tests:** the titles of all three new files cover the request's list. I read `dispatch-profile.test.mjs:20-325,686-725` and `profile-record.test.mjs:171-310,394-447` in full; the assertions are specific and label fixtures versus live runs. All three files are in the `package.json` test script.

### What I did not reach
- The base-versus-working-tree diff of the modified files (no shell).
- The bodies of `profile-report.test.mjs`, `dispatch-profile.test.mjs:326-685` and `profile-record.test.mjs:315-393`.
- The config-runtime RT-24/RT-25 edits beyond grep.
- `audit-report.mjs` lines 1-285 (I checked "CSV unchanged" only through test titles :154 and :438).
- The `summary()` callers at `plugin-runtime.mjs:390-425` beyond grep.
- `README.md`, `plugin/README.md` and the full skill files.
- The content fingerprint (b724…) and the `npm run check` result, which is still pending.
