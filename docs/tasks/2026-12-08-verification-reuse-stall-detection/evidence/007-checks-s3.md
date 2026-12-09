# Check run on snapshot S3 (D029)

- Command: `npm run check` (runs `npm run validate` then `npm test`), run once, not retried.
- Working directory: the worktree root (repository-relative `.`), branch `feat/2026-12-08-verification-reuse-stall-detection`.
- Platform / Node: win32 (Windows 11), Node v26.13.1.
- Start (UTC): 2026-12-08T22:19:52Z
- End (UTC): 2026-12-08T22:41:50Z
- Elapsed: 1318 s (wall clock, `date +%s` before and after)
- Exit status: 1 (the check FAILED: one test failed)
- Full log: kept outside the audit in the ignored scratch folder `.kordrun/scratch/s3-check.log` (2117 lines), not pasted here.

## Snapshot comparison

Snapshot S3 manifest: `evidence/006-content-manifest-s3.json`, fingerprint `6dbc6934a7c66953e0c2a9695f2866904776f288d277f40c9e678b00ab9b0ac9`.

- Before: `plugin-runtime.mjs fingerprint --compare` gave exit 0, unchanged true, the same fingerprint on both sides, no added, removed or changed files.
- After the check run: the same compare gave exit 0, unchanged true, no added, removed or changed files.
- After the step 4 standalone run: a third compare gave exit 0, unchanged true. The evidence is valid for S3.

## validate step

`node tools/workflow/validate.mjs` printed "Workflow definitions and required files are valid." and exited 0. It prints no test counts.

## test step (`node --test` over 52 test files)

| tests | suites | pass | fail | cancelled | skipped | todo | duration_ms |
|---|---|---|---|---|---|---|---|
| 1905 | 8 | 1856 | 1 | 0 | 48 | 0 | 1314019 |

## Failing tests

1. Test: "AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind" (30376 ms), in the suite "kordrun crash recovery" (the suite is reported failed because of it); source: tests/kordrun-recovery.test.mjs, assertion at line 101.
   - First error line: `AssertionError [ERR_ASSERTION]` with the printed `kordrun status --home <home>` result: exit 4, ok false, outcome "checked", collector state "stopped" and healthy false, one warning `cli-differs-from-active` (the CLI is release 0.3.0-dev.1, the active release is 0.3.0-dev.0, as expected for a restore).
   - The assertion is `after.code === CLI_EXIT.OK` (actual 4, expected 0): the status after the recovery was expected to be healthy.
   - This is the same test file, the same assertion line and the same symptom as S1 (evidence/002-checks-s1.md, same sub-case "after app-renamed") and S2 (evidence/004-checks-s2.md, sub-case "after collector-started"). The other seven AC-13 update tests passed in this run, and no other test failed.

## Step 4: tests/kordrun-recovery.test.mjs alone, once, on the same snapshot

- Command: `node --test tests/kordrun-recovery.test.mjs`.
- Start (UTC): 2026-12-08T22:42:07Z; end (UTC): 2026-12-08T22:43:31Z; elapsed: 83 s wall clock (node reported duration_ms 83439).
- Exit status 0. tests 17, pass 17, fail 0, skipped 0. The AC-13 lines as printed:

```
✔ AC-13: an update that dies after plugin-retired is restored by kordrun recover, whole release and nothing left behind (9087 ms)
✔ AC-13: an update that dies after plugin-published is restored by kordrun recover, whole release and nothing left behind (10888 ms)
✔ AC-13: an update that dies after collector-stopped is restored by kordrun recover, whole release and nothing left behind (9201 ms)
✔ AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind (9247 ms)
✔ AC-13: an update that dies after install-json-replaced is finished by kordrun recover, whole release and nothing left behind (8332 ms)
✔ AC-13: an update that dies after collector-started is finished by kordrun recover, whole release and nothing left behind (8801 ms)
✔ AC-13: any other mutating command first recovers an interrupted update, then stops with exit 1 and names the command to run again (10277 ms)
✔ AC-13: an update that dies once the old collector has stopped does not leave the service dead: recover starts the previous collector again (7854 ms)
✔ AC-13: an init that dies after plugin-published is finished by kordrun recover (4053 ms)
✔ AC-13: an init that dies after app-renamed is finished by kordrun recover (4218 ms)
✔ AC-13: an init that dies after install-json-replaced is finished by kordrun recover (4098 ms)
✔ AC-13: an init that dies after collector-started is finished by kordrun recover (5844 ms)
✔ AC-13: recover with nothing to recover changes nothing and exits 0 (4693 ms)
```

- Because the standalone run passed, the base comparison was not performed. Nothing here establishes why the test fails inside the full suite: it passed on its own in 17 of 17 and failed in three full runs (S1, S2, S3), each time in one sub-case of the same suite.

## Subtests of tests/verification-dayflow-shape.test.mjs (as printed; the route counts each row asserts are in the titles)

```
▶ AC17 Dayflow-shaped comparison: route counts for the recorded task shapes, and the device fixtures
  ✔ row Task Flows 006 (code): 4 selected commands, 2 run (build, debug assemble), 2 covered (covered-by-run) (10127 ms)
  ✔ rows Planner Shortcuts 005 and 006-f001: four recorded runs (two forced reruns) map to 2 run, 2 covered; the recorded empty extra_args change nothing (5383 ms)
  ✔ row Task Flows 010 (code after code): a source change after earlier evidence is still 2 run, 2 covered (content-affecting) (3738 ms)
  ✔ row Task Flows 008 (docs plus CLAUDE.md, recorded as a manual whole reuse): 2 run, 2 covered with instruction-changed; stricter than the manual reuse, by design (6727 ms)
  ✔ row Task Flows 012 (docs-only after code): (a) with evidence for the code-equal snapshot 0 run, 2 reused, 2 covered by reused; (b) without it 2 run (13862 ms)
  ✔ row Navigation and Checklists F001 repair (only docs/DATA_MODEL.md changed): 0 run, automatic when tools are recorded on both sides; otherwise reviewed reuse (14847 ms)
  ✔ device fixtures: Task Flows F001 (expanded, incomplete), Task Flows F002 (targeted, passed), Planner Shortcuts F002 (targeted with reviewed reuse) (29959 ms)
✔ AC17 Dayflow-shaped comparison: route counts for the recorded task shapes, and the device fixtures (97664 ms)
✔ AC17 the Dayflow-shaped fixture is self-contained: no path in it points at a Dayflow checkout (1 ms)
```

## Tests of tests/progress-classifier.test.mjs (as printed; 0 failed of 26)

```
✔ AC12 the default thresholds and bounds are the documented starting points; the vocabularies are exact (5 ms)
✔ AC12 mergeThresholds takes project values over the defaults and reports each source; out-of-range values fall back (1 ms)
✔ observations and waits are read from task records: every record is an observation except progress-state; dispatches open implicit agent waits (5 ms)
✔ taskProgressContext: pending work is a dispatch without a result or no final outcome since the latest follow-up start (1 ms)
✔ AC12 idle: no pending work, whatever else is open (it is the first rule) (46 ms)
✔ AC12 waiting-user: a user wait is open however long; it beats usage-limit, CI and command waits (1 ms)
✔ AC12 usage-limit-pause until the declared reset plus grace; then probable-stall without progress, active with it; a missing reset time pauses (2 ms)
✔ AC12 CI wait: waiting-ci up to the CI threshold, then long-running; never a stall; it beats command waits (1 ms)
✔ AC12 command and device waits: active inside the expected time, long-running to the multiple, probable-stall only beyond it and after silence (3 ms)
✔ AC12 agent waits come from dispatches without a result: 60 minutes by default, then long-running, then probable-stall after silence (1 ms)
✔ AC12 no wait open: active within the quiet threshold, quiet to the probable-stall threshold, probable-stall beyond (1 ms)
✔ AC12 each precedence rule beats the next one: a table of two open conditions where the earlier one decides (1 ms)
✔ AC12 inside a declared user, CI or usage-limit wait the state is never probable-stall, with or without collector observations (3 ms)
✔ AC12 (C10a) the collector status alone never changes the classification (3 ms)
✔ AC12 (C10b) adding collector observations never makes a result more alarming (33 ms)
✔ AC12 the result names the observation it relies on and its timestamp label (0 ms)
✔ classification needs a valid evaluation time (1 ms)
✔ AC13 measures: a hand-computed fixture with overlapping waits (44 ms)
✔ AC13 the identity elapsed = wait + declared work + activity + unobserved holds on generated fixtures, all parts at least zero (20 ms)
✔ AC13 measures: no observations or waits is all unobserved; a wait is clipped to the window; an empty window is zero (1 ms)
✔ AC14 detectGaps finds closed silences outside waits; the silence still running is the current state, not a gap (11 ms)
✔ AC14 planProgressRecords: the first call appends the current state with the settled fields and no identifiers of sessions, agents or models (13 ms)
✔ AC14 --record appends only on change: an unchanged state, reason and set of open waits appends nothing (2 ms)
✔ AC14 gaps are recorded after the fact with their interval and detected_at, then the current state as a recovery (1 ms)
✔ AC14 a usage limit declared after the fact reclassifies a recorded stall with a new record that supersedes it; older records are never edited (2 ms)
✔ AC16 no new module calls a process or signal API: no process object, child_process, kill or signal names (13 ms)
```
