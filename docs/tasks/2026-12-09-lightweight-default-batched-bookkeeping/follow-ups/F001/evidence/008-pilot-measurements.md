# F001 evidence 008: live Dayflow pilot measurements

Design and prerequisites: [pilot.md](../pilot.md); requests: [request-old.md](../pilot/request-old.md),
[request-new.md](../pilot/request-new.md), [request-esc.md](../pilot/request-esc.md); driver, settings and analyzers in
[pilot/](../pilot/). Per-session JSON: `pilot/s-*-tokens.json`, `pilot/s-*-command-times.json`, `pilot/s-*-exit.txt`.

## Sessions (Claude Code 2.1.337, print mode, stream-json, model claude-opus-5-5)

| Session | Plugin (from the init event) | Base | Session ID | Started (UTC) | Result |
| --- | --- | --- | --- | --- | --- |
| S-old | `kordrun@skills-dir` 0.2.0-dev.0.2c26b796b737 (installed) | origin/main d6c3ae0, config schema 1 | bd65916f-96ad-4915-8f64-2ac13ce339c5 | 15:15 | exit 0 after 4321 s; draft PR [dayflow#28](https://github.com/mmihaylov94/dayflow/pull/28) |
| S-new | `kordrun@inline` 0.2.0-dev.0.ea69760ab26c (candidate built from kordrun 674ea91; skills-dir disabled) | pilot branch 9518d8c, config schema 2 | 04925196-051f-4d5a-a37e-bac898f945eb | 15:27 | exit 0 after 3492 s; draft PR [dayflow#27](https://github.com/mmihaylov94/dayflow/pull/27) |
| S-esc | same candidate as S-new | pilot branch 9518d8c | 7686ba75-7d71-4181-bda0-97b0dc9c9982 | 15:27 | stopped by the coordinator after 2232 s (user message 003 asked to finish); escalation already recorded |

All three ran concurrently on one Windows 11 machine with one emulator (Dayflow_API_32, emulator-5554), together with
kordrun's hosted CI wait; elapsed times are therefore measured under shared load and S-old ran alone for its first 12
minutes. Gradle caches were warmed once before the sessions (12 min 23 s in the pilot base worktree).

## Routes observed

- S-old: the installed plugin has no route records; it ran its fixed full sequence (6 Agent calls, 5 resumes).
- S-new: `Route: task lightweight (default)`, record 2; one implementer and an independent reviewer (2 Agent calls, 3
  resumes); task outcome 001 completed; delivery published (draft).
- S-esc: `Route: task full (escalation; triggers: ambiguity ...)`, record 4, with questions/001.md: the request asked for
  day headings, but the Weekly tab groups by category and tasks have no day besides an optional deadline. Local-commit
  instruction recorded as override O001. Stopped at stage test-integration; no outcome recorded.

## Tokens (sum of per-message usage over the main transcript and every subagent transcript, deduplicated by message)

| | S-old | S-new | change | S-esc (partial, stopped) |
| --- | ---: | ---: | ---: | ---: |
| input | 564 | 410 | -27% | 410 |
| output | 178,941 | 116,693 | -35% | 180,308 |
| cache read | 27,145,865 | 25,942,266 | -4.4% | 21,021,954 |
| cache write | 878,543 | 777,559 | -11.5% | 851,506 |
| API messages | 268 | 193 | -28% | 198 |
| transcript files (main + subagents) | 7 | 3 | | 5 |
| CLI-reported total_cost_usd (result event) | 13.71 | 12.19 | -11% | not reported (killed) |

The stream-json `result` event's `usage` covers only the session's last turn (S-old 3 turns, S-new 4) and is not used
for the totals. Capture gaps: the Kordrun collector's telemetry was not used for these numbers; costs are the CLI's own
figure, not an invoice.

## Calls and dispatches

| | S-old | S-new |
| --- | ---: | ---: |
| coordinator tool calls (main transcript) | 109 | 115 |
| worker dispatches (Agent + SendMessage resumes) | 11 (6 + 5) | 5 (2 + 3) |
| verification invocations | 15 Gradle calls by the session and its agents; 2 schema 1 evidence files | 3 `verify run` calls (evidence 001 to 003, schema 3), 12 command executions; 2 direct Gradle calls (89 s) |

The live coordinator made slightly more tool calls on the new route than on the old one: the replay's 118 to 35
reduction was not reproduced live. The new session spent its calls on device acceptance (11 adb calls, 9 screenshots
and a semantics dump) and on a repair round; the old session ran 2 verification rounds without device scope.

## Verification and CI wait time

- S-new `verify run` command time (from the evidence's per-command durations): run 001 660 s (android-build 617 s,
  assemble 8 s, install 19 s, android-device-smoke 16 s), run 002 50 s, run 003 297 s; total 1007 s. The adb smoke
  command passed on every run; host tests and the shared check were `covered` by android-build. Device sections:
  001 none recorded, 002 expanded, 003 none (evidence/device/ holds the acceptance notes, screenshots and R001 runs).
- S-old Gradle command time (tool_use to tool_result in its transcripts): 1780 s over 15 calls (15:27 to 15:34 plus
  later calls); adb 158 s over 11 calls.
- CI: S-new used one `ci wait` call (run in the background, 11 polls, 16:14:37 to 16:24:08 = 9 min 31 s, decision ready
  on head 8aa69ee; Android checks ran 16:14:48 to 16:23:07). S-old polled with 7 `sleep 20-25; gh run list` calls
  (16:14:21 to 16:22:25) and then pushed an audit commit f6b5ad5 recording its first head's CI; its readiness bundle
  decided pending (head-recheck-missing), and the new head's Android checks ran 16:22:28 to 16:26:44 after its last poll.

## Wall time

S-old 72 min 01 s; S-new 58 min 12 s (-19%). Under shared load and different start times; one run each.

## Not measured or not available

- No repeated runs, so no variance; the comparison is one pair.
- The escalation session was not completed, so its full-route cost is partial.
- Gradle output withholding by the scrubber was not counted.
- The persistent install was not changed; the candidate was loaded with `--plugin-dir` only.
