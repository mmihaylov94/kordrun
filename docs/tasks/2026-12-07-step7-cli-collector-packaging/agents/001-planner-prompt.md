# D001 planner brief (W-planner, kordrun:planner, draft)

Task: `docs/tasks/2026-12-07-step7-cli-collector-packaging` (feature, unconfigured repository; branch
`feat/2026-12-07-step7-cli-collector-packaging` from `origin/main` 6df3e9a). The exact user request is
`prompts/001.md` in the task directory: read it in full; it is the scope. Roadmap step 7 is in
`docs/WORKFLOW_PLATFORM_ROADMAP.md` (also F-05 in "Step 2 follow-up acceptance" is assigned to step 7).

## Goal
Draft a bounded plan to ship roadmap step 7 in one PR: a private, versioned npm-format tarball with a
`kordrun` executable that installs from a local file without a Kordrun/Dayflow checkout; one explicit
`init` (user-level Claude plugin + Windows collector); project registration, diagnostics, reporting,
service management, update, rollback and removal through that CLI; safe update of a running Windows
collector with automatic recovery and explicit rollback; compatibility checks across CLI, plugin,
collector and audit store before changing anything; tests of the actual tarball from an unrelated
repository after the source checkout is unavailable; docs, roadmap and one task audit.

## Read (targeted, do not reload unrelated specifications)
- `AGENTS.md`, `CLAUDE.md`, `README.md` (status), roadmap step 6/7 and F-05.
- `package.json` (files list, `private: true`, no lifecycle scripts), `scripts/pack.mjs`,
  `tests/package.test.mjs`.
- Step 6 installer: `scripts/plugin-package.mjs` (build/verify/install, refusal reasons, staging and
  publish), `tests/plugin-install.test.mjs` (skim structure), `docs/USER_WORKFLOWS.md` ("Install locally",
  "Upgrade and recovery": currently manual upgrade/rollback only).
- Collector lifecycle: `tools/workflow/collector.mjs` (install with app.new/app.old swap, status, start/stop,
  uninstall, register/unregister/projects, telemetry setup/revert, `collectorVersion` hashing raw bytes =
  F-05, legacy-task refusal, the `KORDRUN_REQUIRE_OVERRIDES` test guard and `DayflowTest-` prefix),
  `tools/workflow/collector-windows.mjs`, `tools/workflow/machine-local.mjs` (location precedence),
  `tools/workflow/audit-store.mjs` (layout version), `tools/workflow/collector-lifecycle.test.mjs` (opt-in
  real Windows scheduler tests; pattern for isolated real-service checks), `docs/AGENT_AUDIT.md` (collector
  guide and limits). `tools/workflow/plugin-runtime.mjs` / `audit-report.mjs` only as needed for `report`.
- `.github/workflows/workflow-tools.yml` (hosted Linux + Windows checks; step 6 added a build/verify step).

## Environment facts (coordinator-observed, read-only queries)
- Windows 11, Node v26.13.1, npm 11.20.0, global npm prefix `C:\nvm4w\nodejs`. CI uses Node 22.
- A live legacy collector task `DayflowTokenCollector` is Running on this machine; `%LOCALAPPDATA%\Dayflow`
  exists; no `Kordrun\TokenCollector`/`KordrunTokenCollector` task, no `%LOCALAPPDATA%\Kordrun`, no
  machine-local file. The live Dayflow collector, the user's `~/.claude` and its personal plugin install
  must never be modified by implementation or acceptance (CLAUDE.md: do not replace the working Dayflow
  collector). All acceptance must use isolated homes, temp directories, `DayflowTest-*` task names,
  non-default ports and test data. WSL2 Ubuntu is available for Linux checks.
- npm publication stays disabled (`private: true`); no external registry access in tests.

## Deliverables of the draft (return as your result; you cannot write files)
1. Goal, explicit exclusions (permission profiles = step 8, Linux Mint background service = step 9, project
   migration = step 10, PostgreSQL = steps 11-13, npm publication), and assumptions.
2. Architecture proposal, concrete enough to settle interfaces before writers start: package layout and
   `bin` entry; where installed releases live and how an exact release is selected and verified (digest /
   sha256 trust anchor, comparable to the step 6 `source_hash` CI line); how the CLI itself relates to the
   managed release (npm global install vs. a launcher into a release store, and what `update`/`rollback`
   change); the compatibility matrix and where each component declares its version (CLI, plugin artifact,
   collector protocol/version, audit-store layout); the collector switch sequence (verify candidate, stop
   only the managed task, switch, start, health check expected version, automatic restore and its health
   verification); explicit rollback to a retained prior release; idempotent `init`; `remove` that preserves
   audit data, registrations, unrelated Claude settings and foreign installs (legacy Dayflow task, a
   non-Kordrun `skills/kordrun`, other plugins); how the step 6 plugin installer's `different-version`
   refusal is handled by a managed upgrade without weakening its refusal of foreign/edited installs;
   F-05 reproducible collector version identity. Reuse existing commands where they fit.
3. Command surface (names, flags, exit codes, JSON output) and the test-guard behavior for every command.
4. Numbered acceptance criteria (AC-xx), each marked how it will be checked: fixture test, real isolated
   Windows service (DayflowTest- task), Linux (WSL / hosted ubuntu), tarball-from-unrelated-repo after the
   checkout is unavailable, or docs review. Cover: first setup, repeated setup, incompatible versions,
   successful upgrade, failed upgrade with automatic recovery, explicit rollback, removal, a registered
   project recording and reporting an event after upgrade, portable commands on Linux, hosted CI line.
5. Code map (files to add/change) and ownership split for at most two implementers plus one test writer
   with disjoint files and the settled interfaces between them; which existing tests must keep passing;
   how new tests are added to `npm test`; which tests are opt-in real-service tests (not in CI).
6. Verification plan: `npm run check` on Windows and WSL, the opt-in real lifecycle run, the tarball
   acceptance script and its evidence files, hosted CI.
7. A compact batch (at most 4) of material questions for the user with options and your recommendation,
   only for decisions that genuinely change the design (for example the CLI/release-store model, or real
   Claude usage in acceptance). Do not ask what project guidance already settles.

Keep the plan bounded: smallest design that meets every numbered request item. Mark anything you cannot
verify from the code as an assumption. Do not implement.
