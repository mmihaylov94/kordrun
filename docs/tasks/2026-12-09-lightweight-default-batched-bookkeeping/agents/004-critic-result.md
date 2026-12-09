I found 2 blockers and 9 major issues. The plan covers most of the request, but two required behaviours can't be built as specified, and several safety and interface details need tightening before work is handed out. I edited no files. I read only the parts of the code relevant to each finding, so a few points are flagged as unchecked.

## Blockers

**B1. The recorder can't tell a feature workflow from a bug workflow.**
- Criterion 4 allows one `kordrun:test-writer` only in bug workflows.
- But `tools/workflow/task-record.mjs` has no notion of workflow type at all (a search for `bug`/`feature` finds nothing). The type exists only in `task.json` (`plugin-runtime.mjs:68`).
- `task-record.mjs` is also loaded on the hook path (`tests/verification.test.mjs:1017`), so it should not start reading new files.
- **Fix:** the `record` command in `plugin-runtime.mjs` reads `task.workflow` and passes it to `recordTask` as an option. Alternatively, add `workflow: feature|bug` to the route event and check it against `task.json`. Tasks without a `workflow` value (legacy) stay unrestricted. Add both cases to the route tests.

**B2. Device scope isn't integrated into `verify run`, and the request requires it ("Use PR #15's routes and device scope").**
- Device runs must carry the fingerprint of the evidence's own content snapshot (`device-scope.mjs:240`).
- In practice they happen after the build commands. The plan, however, takes the device section as an up-front `--annotations` input (plan line 152), so device results would have to exist before the run that produces the build.
- Dayflow, the main consumer, uses `device_acceptance.shared_paths` (`tests/verification-dayflow-shape.test.mjs:46`).
- **Fix:** define a two-step flow.
  1. `verify run` executes the commands and writes schema 3 evidence.
  2. After the device runs, `verify run --prior <that evidence> --annotations device.json` reuses every command automatically (no executions) and writes new evidence with the device section.
- Add a test on the Dayflow-shaped fixture: a shared-path change gives `device_status: incomplete`, which becomes `passed` after the annotation step with zero executions. Put this flow in the replay too.

## Major

**M1. Schema 3 has to be handled everywhere version 2 is, not just as a prior (criterion 16).**
- `verification.mjs` checks `schema_version === 2` at lines 326, 607, 621, 672, 677, 722 (device reuse source) and 753 (check dispatch).
- **Fix:** add one helper (e.g. "version 2 family") used at every one of those sites. Test the chains 2→3 and 3→2, a device reused case whose source is schema 3, and the leak scan over `execution`.

**M2. "gh write calls impossible" is only asserted on a fake call log (criterion 18).**
- `gh api` switches to POST as soon as `-f`, `-F`, `--input`, `-X` or `--method` appears.
- **Fix:** `process-runner.mjs` exposes something like `ghRead(kind, params)` over a closed list of argument templates: the six calls in `plugin/skills/ci/SKILL.md:28-35` plus the head recheck. No free-form arguments.
- Validate the parameters strictly: slug and branch by regex with no leading `-`, PR as an integer, head as a 40-character hex SHA.
- Add a static test that the template list contains none of `-X`, `--method`, `-f`, `-F`, `--input`, `ready`, `merge`, `edit`, `close`, and that `ci-wait.mjs` cannot reach a generic spawn.

**M3. Doing the head recheck inside `ci wait` weakens the existing gate.**
- Today the head is re-fetched immediately before `gh pr ready` (`ci-readiness.mjs:384`; `ci/SKILL.md:97-99`). With the plan, the coordinator acts later, after recording its batches.
- **Fix:**
  - Treat `ci wait`'s `ready` as true only at the time it was observed. The ci skill keeps one fresh recheck and re-evaluation immediately before `gh pr ready`.
  - Forbid commits and pushes while a wait is running, because they cause `head-drift`.
  - Record the CI-wait `progress` start before launching, not afterwards in a batch. The wait's `since` time is the record time (`task-record.mjs:402`), so recording it late makes the timing evidence wrong (plan line 224).

**M4. Criterion 20 and the process guard are inaccurate and too weak.**
- `task-record.mjs:4` and `fingerprint.mjs:3` already import `child_process`, so "only process-runner.mjs may start processes" is false.
- The guard's regex (`tests/verification.test.mjs:1025`) misses `execFile(` and `exec(`, which is exactly what the plan uses for `gh`.
- **Fix:** add `verify-run.mjs` and `ci-wait.mjs` to the guard with explicit allowed-import lists, widen the regex, and reword the criterion to cover new modules only.

**M5. Backward compatibility is worse than the plan states, and token metrics have no test.**
- The record envelope keys are checked exactly (`task-record.mjs:538`), and `readRecords` throws on the first bad record. So a single batch record makes the whole task unreadable to older runtimes, not just that record.
- That includes the report and token export (`audit-report.mjs:10` uses `readTaskRecords`).
- **Fix:** say "whole task" in the minimum-runtime docs. Add a criterion: `runtime report` and the token export on a task with batch and route records give the same metrics as the equivalent single-record task.

**M6. A single `record` call can permanently break a batch.**
- Single records stay outside the lock (`task-record.mjs:919-932`) while batches use it.
- If a single record takes sequence N+1 in the middle of a batch, the batch's exclusive write fails partway, the "superseded" rule refuses any retry, and the remaining events have no recovery path.
- **Fix:** put `recordTask` under `withTaskLock` as well (progress and override writes already are; exit 3 `task-locked`).
- Also compute the batch hash over the canonical raw input events, not the normalized ones. Normalization depends on state and installed profiles, so a retry on a different runtime would otherwise show a false conflict.

**M7. Lightweight enforcement doesn't yet fit follow-ups, bugs and repair rounds.**
- **Where to enforce:** at record time only, like `enforceRuntimeIdentity` (`task-record.mjs:639`, called at 925), never in the replay of history (`stateFor`, line 385). Otherwise a later role change could make old tasks unreadable.
- **Resumes:** say whether "new dispatches" includes resuming a planner from an earlier full-route scope. Follow-ups reuse agents, so this will come up.
- **Bypass:** "scopes with no route record are not restricted" (plan line 52) lets a coordinator skip enforcement just by not recording a follow-up route. Once a task has any route record, require each new follow-up scope to record its route before its first dispatch.
- **Bug roles:** list the allowed bug roles explicitly: `kordrun:bug-investigator`, one test-writer, one implementer, the reviewer.
- **Repair count:** `repair-exhausted` is asserted by the coordinator; the recorder can't count repair rounds. Document that.

**M8. PowerShell execution is fragile, and the shell lines are now a real execution boundary.**
- Rendered lines contain `'`, `$`, `;` and `&` (`command-render.mjs:12,68`). Passing `pwsh -Command <line>` through Node's Windows command-line escaping is risky.
- `extra_args` are arbitrary coordinator-written strings (`verification.mjs:186`).
- **Fix:**
  - Use `-NoProfile -NonInteractive -EncodedCommand <base64 UTF-16LE>`.
  - Add a corpus of shell metacharacters in `extra_args`, executed for real on both CI operating systems, asserting the child receives literal arguments.
  - Define timeout behaviour: kill the whole process tree on Windows, result `timed_out: true` and not passed. Say whether the timeout is per command (configured `expected_minutes`, `verification.mjs:871`) or for the whole run.
  - Define what happens when the commands change files: the existing check marks the evidence invalid with `changed-during-run` (`verification.mjs:614-618`). `verify run` should report that outcome clearly, not just write evidence that is known to be invalid.

**M9. The scrubbing rules for committed output are too vague for a public repository.**
- **Fix:** make the scrub set testable:
  - the repository root in native, `realpath.native` (8.3 short names), forward-slash, JSON-escaped and MSYS `/c/...` forms (reuse `escapedForms`, `task-record.mjs:941-956`);
  - the home directory, username, hostname and temp directory;
  - token patterns (`ghp_`/`gho_`/`ghs_`/`github_pat_`, `npm_`, Bearer headers) and the values of environment variables named like TOKEN, SECRET, PASSWORD or KEY.
- Decode raw bytes with `decodeText` (`verification.mjs:56`), and run the leak check before the final evidence is written (fail closed).

## Minor

- **Polling cost:** for configured tasks every `ci wait` poll runs `ciReadinessMain`, which runs `verify check` over a full repository manifest (`ci-readiness.mjs:755-757`, `plugin-runtime.mjs:558-560`). `ci_state` ignores the verification area, so skip verification on intermediate polls and run it only for the final evaluation. Fetch rulesets and branch once per wait.
- **Unconfigured tasks:** state that `ci wait` supports them (ci-readiness already does, `ci/SKILL.md:13-14`; `verification: null`), so this repository can use it.
- **`--full` flag:** add it to the task, bug and follow-up argument hints (`bug/SKILL.md:5`). The saved prompt must keep `--full` verbatim, or the quote check fails. A follow-up's default route should name the follow-up's own prompt as evidence.
- **Approval boundary:** I did not confirm whether any permission profile or user allow rule covers `node …plugin-runtime.mjs` broadly (there is no match in `claude-settings.mjs`). If one does, `verify run` executes without a fresh approval. Document this as part of the boundary the user accepted.
- **Replay credibility:** script the old path from the actual skill steps (`test/SKILL.md:25-40`; `ci/SKILL.md:21-99`, about 6 `gh` calls per poll plus bundle, evaluation and recheck), with a citation per modeled step. Use a fixed clock and a fixed number of fake polls. Add one measured anchor: this task's real dispatch and record counts.
- **Ownership:** `plugin-runtime.mjs` (implementer B) maps the lock error thrown by the record code in `task-record.mjs` (implementer A). Pin the shared error code in the interfaces. Otherwise the split is disjoint.
- **Scope:** this is one large PR. If it needs trimming, simplify the `abandoned_runs` bookkeeping and the settle-time rule. Keep retry without reruns, which the request requires.
- **Waiting in the background:** document the fallback when no completion notice arrives. The coordinator checks once, or reads `wait.json` on resume, and never loops.

Relevant files:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-09-lightweight-default-batched-bookkeeping\agents\002-planner-result.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\device-scope.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\command-render.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tests\verification.test.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md
