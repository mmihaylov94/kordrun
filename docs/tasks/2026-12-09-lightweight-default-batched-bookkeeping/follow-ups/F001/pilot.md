# F001 live Dayflow pilot: design and prerequisites

Decision: question 001 ("I launch headless runs"). The coordinator starts each pilot session as a separate headless
Claude Code process (`claude -p --output-format stream-json --verbose`) in its own Dayflow worktree. This is the
pilot's one exception to the plugin's no-nested-session rule; no Kordrun workflow is nested in this task's own
conversation. The persistent user-level install (`kordrun@skills-dir`, 0.2.0-dev.0.2c26b796b737) is not changed.

## Prerequisites observed (2026-12-09)

- Claude Code 2.1.337 (terminal CLI), Node 26.13.1, gh authenticated, Git for Windows.
- Android: adb (platform-tools), emulator AVDs Dayflow_API_26, Dayflow_API_32, Medium_Phone_API_36.1, Pixel_8; no
  device attached before the pilot. Java from Android Studio's JBR. Gradle through the Dayflow wrapper.
- Dayflow `main` at d6c3ae0, clean, no Git hooks, no legacy Kordrun/Dayflow hooks in `.claude/settings.json`.
  Its `kordrun.config.json` is schema 1. Required check: "Android checks" (Dayflow CI, ubuntu-24.04, about 9 to 14
  min on recent PRs).
- The installed plugin has no version 2 configuration support (no verification-route or device-scope modules), so the
  old route runs on Dayflow's current schema 1 configuration, and the new route on the pilot branch's version 2 one.

## Pilot branch

`pilot/2026-12-09-kordrun-routes` from origin/main d6c3ae0, one commit 9518d8c "Pilot only: Kordrun version 2
configuration and a device smoke command": schema 2, `covers` on android-build, `expected_minutes` per command,
`device_acceptance.shared_paths` = apps/mobile/composeApp/src/commonMain, a pilot-only `android-device-smoke` command
(`adb shell "am start -W -n app.dayflow/.MainActivity && sleep 3 && pidof app.dayflow"`; Windows target `adb.exe`
because the loader refuses `&&` for an extensionless, possibly batch, target: `arg.batch-metachar`) and a pilot-only
`pilot-device-smoke` rule (android-install-debug, android-device-smoke). The candidate loader accepts it on windows and
linux with no diagnostics. Never merged; any draft PR from it stays draft.

## Sessions

| Session | Plugin | Worktree base | Request | Delivery |
| --- | --- | --- | --- | --- |
| S-old | installed 0.2.0-dev.0.2c26 (skills-dir) | origin/main (schema 1) | bounded change X | draft PR to main, real CI wait |
| S-new | PR candidate via `--plugin-dir`, skills-dir disabled by `--settings` | pilot branch (schema 2) | the same change X | draft PR to main, real CI wait (`ci wait`) |
| S-esc | PR candidate, as S-new | pilot branch | change Y with a genuine escalation trigger | local commit only |

Captured per session: the stream-json `result` event (usage input, output, cache-read and cache-write tokens, cost,
duration_ms, duration_api_ms, num_turns), the transcript JSONL and its subagent transcripts (per-message usage, so
subagent tokens are counted), wall time from the driver, verification time from the evidence files, and CI wait time
from the PR's check runs and the session's own records. Gaps are recorded, not estimated.

## Warm-up

Before the sessions the emulator is booted and Gradle's caches are warmed once in the pilot base worktree
(host tests and the debug assemble), so neither route pays a cold start the other does not.
