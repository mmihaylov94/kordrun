# D011 result (W-tests)

Saved by the coordinator from the completion notification text (the harness neutralized `<` as `&lt;`; restored).

The acceptance script is complete and the tests are aligned with the I2 decisions, but none of the new or changed tests have run. I did not run the shared suites or the acceptance script, so the run in your step 3 is still waiting for your go-ahead on I2. Every changed file passes `node --check`, and I checked the script's path-redaction helper in isolation.

## Acceptance script
`scripts/acceptance/step7-tarball.mjs` now has both phases. The command lines are in its header comment.

**Build phase**
- Each variant (T1, CRLF T1, T2, T3, T4) gets a fresh `git clone` of the commit and is packed with the clone's own `npm run --silent release:pack`.
- Isolated npm environment: separate cache, user config and global config, offline, unreachable registry.
- The script records `release_hash`, sha256, plugin and collector versions, and file count. It checks that the T1, CRLF-T1, T2 and T3 base versions are distinct, that default and CRLF clones give the same identity, and that the three collector versions are distinct.
- It scans every tarball for references to the clones, the checkout and the user home (AC-04), then deletes the clones.
- It writes `releases.json`, `build-results.json` and `build-results.md`.

**Run phase**
- Environment: an unrelated repo with a local bare origin, `KORDRUN_REQUIRE_OVERRIDES=1`, a `DayflowTest-<id>` task name, a free port, and temporary `KORDRUN_HOME`, `CLAUDE_CONFIG_DIR`, `KORDRUN_AUDIT_HOME`, npm prefix and npm config.
- **`windows-service` mode.**
  - Install and identity checks: T1 install, version, verify, check with a wrong hash and a wrong sha256, an edited installed file giving `content-changed` (restored afterwards), the T4 refusal by `check` with the version unchanged, and a foreign `skills/kordrun` refused.
  - First `init --tarball`: healthy task and plugin hash, foreign settings and `skills/other-plugin` unchanged. Then a repeated init, status, doctor and service status, and project register.
  - Plugin runtime `start` and `bind`, using the installed plugin copy with the package copy as a recorded fallback. A synthetic OTLP event, then `kordrun report` counts.
  - Upgrade to T2: `check` T2, npm install T2, `init` refused with `use-update`, then `update`. It asserts a new `instance_id` and `started_at`, the plugin replaced, T1 retained, and the second `DayflowTest-<id>-other` task (created with schtasks) unchanged by its XML hash. Pre-upgrade events are still counted, and a new event is counted.
  - T3 failed update with `--wait-seconds 12`: exit 5, T2 healthy again, T2 plugin back, state unchanged, a new event recorded, and the printed npm command run in a shell restores the CLI with no `cli-differs-from-active`.
  - `use-rollback` from the T1 CLI, an unknown `--to`, rollback to T1 with its printed command, and the lock check (a child holds the home lock; `update` and `service stop` get `kordrun-locked`).
  - Remove: data, registrations, foreign state and the second task are kept. A later init sees the registration.
  - Cleanup: every `DayflowTest-<id>*` task is deleted, and any test collector on the run port is killed by PID only.
- **`portable` mode (Linux or WSL).**
  - Install checks: install, version, verify, check and edited file.
  - `init --no-collector`, `service` exit 7, status and doctor, project register and list.
  - Runtime start and bind, then report with no events.
  - Plugin-only update to T2 and rollback to T1 with the printed command.
  - Foreign state kept, then remove.
- Both modes take the isolation snapshot before and after, and the script records its results in `results.json` and `results.md` in `--out`. The snapshot covers both legacy task XML hashes, the `Dayflow\collector` tree, the live store's `layout.json` and `projects/`, `~/.claude/skills/kordrun` and `~/.claude/settings.json`.
- Labels are `real-service`, `tarball` and `fixture`. Checks asserted elsewhere are recorded as `reference` (the scheduler call order, for example), and unrun checks as `not-run`. Paths are replaced by `<run-root>`, `<checkout>`, `<user-home>`, `<tarballs>`, `<out>` and `<tmp>`.
- AC-20 and AC-24 are recorded as not covered by the script; they come from the pull request. The first live run may need adjustments, especially the plugin runtime start/bind and the OTLP count. A failure of that kind is recorded as a failed check, not hidden.

## Test alignment, written but not run
- **`tests/kordrun-cli.test.mjs`** (now 25 tests; syntax-checked, not run):
  - `service stop` expects outcome `stopped` and `service start` expects `started`.
  - After a rollback, the T2 CLI can run `update` again and gets `upgraded`.
  - New tests:
    - T1b (same base version, different hash) is an `update`.
    - A CLI with a lower base version gets `use-rollback`, with a T2 install and a T1 CLI.
    - A planted `.kordrun-install-<uuid>` folder is reported as `leftover-staging` by status, doctor and recover, and is never deleted.
    - The guard cases for an installed home, covering `telemetry setup`, `revert` and `status` with `--settings` inside the redirected real `.claude`.
- **`tests/kordrun-recovery.test.mjs`:** any `.kordrun-install-*` folder left by a crash must still exist after `recover` and be named in a `leftover-staging` warning. The "any other mutating command first recovers" test is unchanged and still depends on the I2 fix.
- Until I2 lands, these should fail: the leftover-staging test, the `started`/`stopped` outcome assertions, and the recover-first test. Nothing else is expected to change.

## Caveats
- Plain `run` and `build` result files differ in name on purpose: build writes `build-results.*`, run writes `results.*`. Use separate `--out` directories per mode.
- The `taskkill /IM node.exe` slip from the previous run is not repeated. The script kills only PIDs read from its own port's `/health`.

## Next step
Waiting for your signal that I2 is done. I will then run `node --test tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs` once, sequentially, and report counts.

Files: `scripts\acceptance\step7-tarball.mjs`, `tests\kordrun-cli.test.mjs`, `tests\kordrun-recovery.test.mjs`, `tests\package.test.mjs`.
