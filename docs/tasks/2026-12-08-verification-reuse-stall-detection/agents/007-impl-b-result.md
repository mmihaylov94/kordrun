# D007 result (W-impl-b, completed)

Exact final report returned by Implementer B, copied from its completion notification. Reported usage: 89 tool uses,
2469764 ms, 223125 subagent tokens.

---

# D007 implementation report (W-impl-b, Implementer B)

The progress and stall-detection part (§5, §7.2, §7.3) is in place in my four owned files. The five targeted existing test files pass with no regressions. The new behaviour was checked only with my own throwaway smoke scripts, because the test writer's progress tests are not written yet. One acceptance criterion (AC12) contradicts the plan as written and needs a decision (see the first limitation).

## Files changed (only my owned files)
- `c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\progress.mjs` (new): no imports, no use of `process`, no process or signal calls.
- `c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\task-record.mjs`: the two new record types, their replay rules, ledger and `status.md` rendering, `appendProgressStates`, an optional `now` on `recordTask`, and help text. It does not import `progress.mjs`.
- `c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\plugin-runtime.mjs`: the `progress` command, resume integration (C6), collector mapping, and help text.
  - Help includes `verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>]`.
  - `progress.mjs` and `audit-report.mjs` are imported only dynamically, in `progress` and resume.
- `c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\audit-report.mjs`: a "Progress measures" section built only from recorded `progress-state` records. It does not import `progress.mjs`.

## Exported signatures as implemented
**`progress.mjs`**
- Constants: `DEFAULT_THRESHOLDS` and `THRESHOLD_BOUNDS` (frozen), `PROGRESS_STATES` (8 states), `PROGRESS_REASONS` (14 codes), `WAIT_KINDS`.
- `mergeThresholds(project)` returns `{thresholds, source}`. It accepts the thresholds object or `{thresholds}`; an invalid or out-of-range value falls back to the default.
- `observationsFromRecords(records)` returns `[{at, source:'record'|'progress', kind, timestamp_source:'recorded', sequence}]`. `progress-state` records are excluded.
- `waitsFromRecords(records, {resolvedCommands})` returns `[{kind, ref, started_at, ended_at, expected_minutes, expected_source, resets_at, declared_after_fact, implicit, start_sequence, end_sequence}]`. Each dispatch adds an implicit agent wait.
- `classifyProgress({now, observations, waits, pending=true, thresholds, collector})` returns `{state, reason_code, reason, recovery_action, open_wait, last_progress, collector}`. `collector` is only passed through.
- `progressMeasures({start, end, observations, waits, quietMs, graceMs})` returns the five measures. The identity `elapsed = wait + declared work + activity + unobserved` holds by construction.
- `detectGaps({observations, waits, thresholds, from, to, pending})` returns `[{interval:{from,to}, last_progress, reason_code}]`.
- `planProgressRecords({records, observations, waits, thresholds, thresholdsSource, now, collector})` returns the `progress-state` events to append.

**`task-record.mjs`**
- `appendProgressStates(root, taskPath, events, {tasksRoot, now})` runs under `withTaskLock` and returns `{appended, records, staleLock, ...views}`.
- `recordTask(..., {now})`.

## Deviations, with reasons
1. **Extra export `taskProgressContext(records)`** returning `{pending, phase, start, pending_at}`. The runtime and `planProgressRecords` both need to know whether work is pending, and the planned export list has nothing that provides it.
2. **After a usage-limit reset, the remaining rules apply** instead of a fixed `active`. If something was observed after reset plus grace, the pause is treated as over and classification continues (CI, declared work, then the no-wait rule). The literal "otherwise active" would hide every later stall for as long as the wait stays open.
3. **Choosing among several open command, device or agent waits:** the least alarming result wins. One piece of declared work still inside its expected time explains the silence.
4. **Agent waits always use `agent_long_running_minutes`**, as §5.2 says. `expected_minutes` is accepted only when a command or device wait starts.
5. **`declared_after_fact` is allowed only on a usage-limit wait start and requires `started_at`.** If the declared `resets_at` has already passed when it is recorded, the wait closes at its own record, so it never stays open.
6. **Where gap detection starts:**
   - It begins at the last `progress-state`. With none, it begins at the task's first `progress` record; with no progress record at all, it finds nothing. This avoids marking a long older history as stalls.
   - The silence still running at "now" is the current state, not a gap.
   - A live probable stall already recorded is not recorded again as a gap.
7. **"Open wait changed" comparison:** `progress-state` has no `open_wait` field (I kept the plan's exact shape), so `--record` compares the set of open waits at the last record's `detected_at` with the set now. A recorded `recovered` followed by active / `recent-progress` counts as unchanged.
8. **Reclassification** applies only to waits declared after the fact and recorded after the stall record. The whole stall interval is superseded even when the overlap is partial.
9. **`status.md` section** appears when either a `progress` or a `progress-state` record exists, not only `progress-state`. Tasks with neither stay byte-identical.
10. **Live view reads configuration:** for configured tasks it uses `taskConfiguration` and the latest *recorded* resolution's `effective`. `--record` on a task whose configuration changed since the last resolution exits 3 (`config-changed-unresolved`), like `record` does.
11. **Extra output fields:** `ok`, `schema_version`, `would_record` (live view only), `warnings`, `notes` and `stale_lock` on `kordrun-progress`. Resume's `progress` reports `reason: 'unchanged'` when nothing changed, and `reason: 'error'` with a message for errors other than the lock (resume never fails because of progress).

## Commands run and results
- `node --check` on all four modules: OK.
- Static guard re-check of `progress.mjs` with the AT-12 regexes: no imports, no process API, no `process` word. Neither `task-record.mjs` nor `audit-report.mjs` mentions or imports `progress.mjs`. `plugin-runtime.mjs` has no static import of it. Note: the AT-12 import regex treats any `from` directly before a quote as an import, so I reworded strings like `(from '`.
- `node --test --test-reporter=tap tests/outcome-record.test.mjs tests/profile-report.test.mjs tests/historical-resume.test.mjs tests/config-runtime.test.mjs tools/workflow/workflow.test.mjs`: 207 tests, 205 pass, 0 fail, 2 skipped (both existing Windows filesystem skips). Implementer A's in-progress files were in the tree at the time.
- Scratch scripts, outside the repo: `C:\Users\mmiha\AppData\Local\Temp\claude\s\491716877017\scratchpad\progress-smoke.mjs`, `progress-cli.mjs` and `report-smoke.mjs`. All pass, covering:
  - all 8 states with fixed clocks, and the measures identity with overlapping waits;
  - gap intervals, the phase-repeat rejection, duplicate-open and unmatched-end rejection, and `progress-state` refused as input;
  - after-the-fact gap plus `recovered`, reclassification with `supersedes`, no record when nothing changed, and no privacy keys;
  - CLI exit codes 0/1/2/3, the live view writing nothing, resume leaving tasks without progress records untouched, and the report and help output.

## Limitations and open points
- **AC12 contradicts §5.1/§5.2.** The plan's "removing all collector observations never turns a non-stall state into a stall" cannot hold when collector events count as activity under the step 6 "time since the last observation" rule. For example, with the last record 60 minutes ago and an API request 1 minute ago, the result is active; remove the request and it becomes probable-stall. What does hold: the collector status (`unavailable`, `unbound`, or `available` with no events) never changes the classification on its own, and collector events can only move the result away from a stall. The coordinator should settle this with the test writer.
- `appendProgressStates` (and so `--record` and the resume integration) needs a git repository for the lock. `recordTask` does not.
- My CLI smoke run used the machine's real user audit store through `userStoreDir`, because my environment variable name did not override it. The access was read-only (`openStore` with `create: false`). Real tests should use the existing test-guard pattern.
- The default thresholds are untested starting points, as §5.3 says. No live Dayflow or Claude run was done. The tests and docs are owned by others and not touched by me.
