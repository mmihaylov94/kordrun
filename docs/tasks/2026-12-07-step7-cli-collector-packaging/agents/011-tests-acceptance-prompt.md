# D011 test writer resume: acceptance script and test alignment (W-tests)

Same ownership as D007. I2 is fixing product code in parallel (recover-first ordering; `use-rollback` only for a
lower base version, decisions/004-implementer-open-questions.md; `leftover-staging`/`leftover-retired` warnings;
`service start|stop` outcomes `started|stopped`). Do not run the shared suites while I2 is writing.

1. **Complete `scripts/acceptance/step7-tarball.mjs`** (R2 section 4 wave 3, AC-02, AC-04, AC-05 T, AC-06 to AC-12,
   AC-14, AC-15, AC-19 L, AC-22, AC-24): build phase from a fresh `git clone` of a given commit into a temp dir
   (T1 base `0.3.0-dev.0`; T2 base `0.3.0-dev.1` with an `APP_FILES` change; T3 base `0.3.0-dev.2` whose collector
   exits on `run`; T4 with `audit_layouts: [2]`), each through the clone's own `npm run release:pack`; record
   `release_hash`/sha256/plugin/collector versions; delete the clone. Run phase from an unrelated temp git
   repository with a local bare `origin`, with `KORDRUN_REQUIRE_OVERRIDES=1`, a `DayflowTest-<id>` task name, a free
   port (not 4319/4320), and temporary `KORDRUN_HOME`, `CLAUDE_CONFIG_DIR`, `KORDRUN_AUDIT_HOME`, npm prefix, npm
   cache and userconfig. `--mode windows-service`: first init (with `--tarball`), repeated init, incompatible T4
   refused by `check` with `kordrun version` unchanged, project register, plugin runtime `start` + `bind` in the
   unrelated repo (installed package files only; record the fallback if used), synthetic OTLP event and
   `kordrun report` count before and after the upgrade, check -> npm install T2 -> update (healthy at T2, new
   instance, second unrelated `DayflowTest-` task untouched), failed T3 update (exit 5, T2 healthy, plugin back,
   new event still recorded and reported, CLI restored via the printed command), rollback to T1 and CLI restore,
   remove (data/registrations kept; later init sees them), final cleanup that removes every `DayflowTest-<id>`
   task it created. `--mode portable` (WSL): pack identity, prefix install, version/verify/check, init
   `--no-collector`, project, report, plugin-only update and rollback, remove, `service` exit 7. Isolation snapshot
   before/after (read-only; R2 AC-08 list). Writes `results.json` and `results.md` to a given output directory,
   labelling each check `real-service`, `tarball`, or `fixture`, with timings. Never print or write the real
   user's absolute paths into the results (use labels such as `<run-root>`).
2. **Align tests** with the I2 changes above (use-rollback with a lower base version; started/stopped outcomes;
   leftover warnings), and add the `telemetry --settings` guard cases for an installed home.
3. When I2 reports done (the coordinator will tell you), run once, sequentially: `node --test
   tests/kordrun-cli.test.mjs tests/kordrun-recovery.test.mjs tests/collector-upgrade.test.mjs` and report counts.

Rules: no machine-wide process kills (never `taskkill /IM node.exe`; kill only PIDs your test started); do not run
the acceptance script yet (the coordinator schedules it on the frozen candidate); no real services or defaults.
End the run with a report before the turn limit.
