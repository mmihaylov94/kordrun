# D014 result (W-docs, DRAFT)

Saved by the coordinator from the completion notification text (`&lt;`/`&gt;` restored to angle brackets).

Patch proposal for D014 (DRAFT, nothing edited). I read `bin/kordrun.mjs`, `tools/cli/main.mjs`, `tools/cli/lifecycle.mjs`, `scripts/release-pack.mjs`, the F-05 part of `tools/workflow/collector.mjs`, `package.json`, the CI step in `workflow-tools.yml`, decision 004, and the current text of the five docs.

**Confirmed in code:** exit codes; the `--wait-seconds`, `--tarball`, `--telemetry`, `--no-collector` and `--to` flags; the `collector-legacy-task`, `different-version`, `collector-unsupported-platform` (exit 7), `use-update`, `use-rollback`, `no-retained-tarball`, `data-kept` and `cli-differs-from-active` outcomes; keeping the current release plus 2 previous; the printed `npm install -g --offline [--prefix …] "<tgz>"` restore command; F-05 `1.1.0+<hash12>`; and the `version-mismatch` refusal at supervisor start.

**Not confirmed (marked in the text or flagged below):**
- No live behaviour is claimed anywhere.
- I did not run the tests, so the "(fixture-tested)" statuses assume the listed test files pass at S1. I did not read the test files.
- I did not check whether the isolated-trial temporary folders pass the guard's `insideRealDefault` check.
- The recovery path from `version-mismatch` is described only as `kordrun remove` then `kordrun init`.
- I did not look up the R2 AC ids, so the checklist cites test files instead.

All replacement blocks below use exact current text as `old`.

---

## 1. `docs/USER_WORKFLOWS.md`

**1a.** Replace this sentence (line 41):
```
without any change; see "Upgrade and recovery". Automatic upgrade and rollback are not provided.
```
with:
```
without any change; see "Upgrade and recovery". The plugin installer never upgrades by itself; the packaged
command line ("Packaged command line") switches releases and can roll them back.
```

**1b.** Replace lines 139-140:
```
Automatic upgrade and rollback and packaging of the command-line tools and collector are later roadmap
work (step 7 and after).
```
with:
```
Upgrade and rollback of a whole Kordrun release (plugin and collector together) are done by the packaged
command line, see "Packaged command line". The manual steps above remain for a plugin installed with
`plugin:install`.
```

**1c.** Insert this new section immediately before `## Run and resume`:

````markdown
## Packaged command line

`kordrun` is a private, locally installed command (npm-format tarball, never published; `private: true`).
One release contains the CLI, the shared tools, the plugin artifact and the collector. `kordrun init` installs
the plugin (and on Windows the collector service) from it; `kordrun update` and `kordrun rollback` switch both
together, and restore the previous release when a step fails. It needs Node 22+ and works without a Dayflow
checkout. A checkout or a `pack:local` archive has no `kordrun-release.json`: it reports `released: false` and
cannot change an installation. Live results are recorded in the roadmap step 7 checklist, hosted CI results in
the pull request.

**Build and verify the tarball** (from a Kordrun checkout):

```sh
npm run release:pack
```

This writes `dist/kordrun-<version>.tgz` and `dist/kordrun-<version>.tgz.json` and prints one JSON line. The
version is `<base>.r<first 12 characters of release_hash>`. The sidecar holds `tarball_sha256`, `release_hash`,
`plugin_source_hash` and `collector_version`. Before the first install compare the file hash with the sidecar:

```powershell
(Get-FileHash dist\kordrun-<version>.tgz -Algorithm SHA256).Hash.ToLower()
```
```sh
sha256sum dist/kordrun-<version>.tgz
```

**Trust anchor and its limits.** Compare `release_hash` (and `version`) with the hosted CI line
`Kordrun release: version=<version> release_hash=<64hex> plugin_source_hash=<64hex> tarball_sha256=<64hex>`. Only
`release_hash` is equal across the Linux and Windows jobs; `plugin_source_hash` differs from the step 6 plugin line
by design (the release plugin embeds the release version) and `tarball_sha256` identifies that job's file only.
The sidecar and `kordrun verify` prove that a tarball is consistent with itself, not where it came from; there is
no signature and the CI line belongs to a pull request head. Once installed, `kordrun verify --release-hash <hex>`
checks the installed package against the trusted value, and `kordrun check <tarball> [--sha256 <hex>]` verifies a
tarball and its compatibility without changing anything.

**First install and setup** (Windows installs the collector service; add `--tarball` so rollback can print a
restore command):

```powershell
npm install -g --offline dist\kordrun-<version>.tgz
kordrun verify --release-hash <release_hash from the CI line>
kordrun init --tarball dist\kordrun-<version>.tgz
kordrun init --tarball dist\kordrun-<version>.tgz --telemetry
```

Run only one of the two `init` lines. Telemetry is an opt-in (`--telemetry`, or later `kordrun telemetry
setup|revert|status [--settings F]`); `init` without it never edits Claude settings. `init` is repeatable and
finishes an interrupted setup. Options: `--home`, `--config-home`, `--install-dir`, `--data-dir`, `--port`
(default 4320), `--task-name`, `--no-collector`, `--settings`, `--wait-seconds`. Then fully restart Claude and
VS Code.

Daily use:

```sh
kordrun status                      # installation, plugin, collector, integrity (read-only)
kordrun doctor                      # status plus compatibility, retained releases and lock checks
kordrun project register <repo>     # also: unregister [path], list
kordrun report docs/tasks/<task-id> # run inside the repository
kordrun service start               # also: stop, status (Windows)
```

**Update, rollback, recovery, removal:**

```sh
kordrun check <new.tgz> --sha256 <hex>
npm install -g --offline <new.tgz>
kordrun update --tarball <new.tgz>
kordrun rollback                    # to the previous release; or: kordrun rollback --to <version>
kordrun recover                     # finish or undo an interrupted init, update, rollback or remove
kordrun remove
npm uninstall -g kordrun
```

`update` applies the release of the `kordrun` that runs it, so install the new tarball with `npm install -g`
first. It refuses an older CLI (`use-rollback`) and nothing changes. The current and two previous releases are
retained. `rollback` switches the plugin and collector back but cannot reinstall the old CLI itself: it prints
the command to restore it, `npm install -g --offline "<retained tarball>"`, only when the release was staged with
`--tarball`; otherwise it warns `no-retained-tarball` and you reinstall that release from your own copy. Until you
do, `status` warns that the CLI differs from the active release. When `update` fails and restores the previous
release it exits 5 and prints the same command. `remove` deletes the managed plugin copy, collector task and
install, and release store and keeps the audit data (`data-kept`); then run `npm uninstall -g kordrun`.

**Exit codes.** 0 ok; 1 refused, nothing changed; 2 usage; 3 not installed; 4 installed but the collector is not
healthy; 5 failed and the previous release was restored; 6 restore failed (run `kordrun recover`); 7 unsupported
platform. `--json` prints one result object instead of text.

**Isolated trial.** Use this instead of a real account. While `KORDRUN_REQUIRE_OVERRIDES=1` the CLI refuses
default locations, the default ports 4319 and 4320 and any task name that does not start with `DayflowTest-`.
Whether a particular temporary folder is accepted by the guard was not checked here; a refusal names the cause.

```powershell
$trial = Join-Path $env:TEMP "kordrun-trial"
New-Item -ItemType Directory -Force "$trial\claude","$trial\data","$trial\collector" | Out-Null
$env:KORDRUN_REQUIRE_OVERRIDES = "1"
$env:KORDRUN_HOME = "$trial\home"
$env:CLAUDE_CONFIG_DIR = "$trial\claude"
$env:KORDRUN_AUDIT_HOME = "$trial\data"
$env:KORDRUN_COLLECTOR_HOME = "$trial\collector"
kordrun init --task-name DayflowTest-trial1 --port 43210 --tarball dist\kordrun-<version>.tgz
kordrun status
kordrun remove
Remove-Item Env:KORDRUN_REQUIRE_OVERRIDES,Env:KORDRUN_HOME,Env:CLAUDE_CONFIG_DIR,Env:KORDRUN_AUDIT_HOME,Env:KORDRUN_COLLECTOR_HOME
Remove-Item -Recurse -Force $trial
```

```sh
trial="$(mktemp -d)"
mkdir -p "$trial/claude" "$trial/data" "$trial/collector"
export KORDRUN_REQUIRE_OVERRIDES=1 KORDRUN_HOME="$trial/home" CLAUDE_CONFIG_DIR="$trial/claude" \
  KORDRUN_AUDIT_HOME="$trial/data" KORDRUN_COLLECTOR_HOME="$trial/collector"
kordrun init --no-collector --tarball dist/kordrun-<version>.tgz   # Linux: plugin only
kordrun status
kordrun remove
unset KORDRUN_REQUIRE_OVERRIDES KORDRUN_HOME CLAUDE_CONFIG_DIR KORDRUN_AUDIT_HOME KORDRUN_COLLECTOR_HOME
rm -rf "$trial"
```

On Windows the collector flags of the first block (`--task-name DayflowTest-<id>`, a free non-default `--port`)
apply. A POSIX shell on Windows (Git Bash) with the collector was not confirmed. Do not delete the trial folder
before `remove`: it removes the scheduled task and the install.

**Real account.** Not exercised here: `init` refuses while a legacy `Dayflow\TokenCollector` or
`DayflowTokenCollector` task exists (`collector-legacy-task`; replacing an existing collector is later work), and
while `skills/kordrun` holds a schema 1 personal plugin (refused as `different-version`; `init` never replaces a
plugin it did not record). `--no-collector` skips only the first refusal. Remove the old copy yourself, or keep
using it, as described under "Upgrade and recovery".

**Sessions and platforms.** Claude sessions that are already open keep the plugin copy they loaded; fully restart
Claude and VS Code, or start a new session, after `init`, `update`, `rollback` or `remove`. On Linux there is no
background service yet (step 9): `init` without `--no-collector` and `kordrun service` exit 7; `--no-collector`,
`project`, `report`, `status`, `doctor` and the lifecycle commands work. An update stops the collector briefly,
and events sent during that window may be lost.

````

**1d.** In the "Configured and unconfigured projects" bullet "Not enforced or not migrated", replace
```
full YAML parsing of workflow files
  (undeterminable facts need decisions); installer automation, collector install/update packaging and live service
  upgrade. A repository must remove
```
with the same text, replacing only `installer automation, collector install/update packaging and live service\n  upgrade.` by `installer automation outside the packaged command line, a Linux service (step 9) and replacing an existing Dayflow collector.` If the line breaks do not match the file, edit the sentence in place.

---

## 2. `docs/AGENT_AUDIT.md`

**2a.** Append to the end of the "Kordrun names, legacy names and stores" bullet that ends `This change does not install, upgrade or replace a running service.` (line 109):
```
 The packaged `kordrun` command later installs and updates a managed collector (see "Packaged collector update and restore"); it still refuses to replace a legacy-named task.
```

**2b.** Replace lines 145-147:
```
- Collector version IDs hash raw bundled file bytes. LF/CRLF-only differences can produce an outdated
  warning even when program text is unchanged. A version mismatch alone does not establish a code change;
  compare the bundled files before choosing an update. Reproducible package identity is tracked as F-05.
```
with:
```
- Collector version identity (F-05): a collector built by step 7 or later is `1.1.0+<hash12>`, a hash over the
  app files in a fixed order of their canonical text (valid UTF-8 with a leading BOM removed and CRLF as LF).
  Line endings and a BOM do not change it, an edited file does, a missing file is refused
  (`collector-files-missing`), and a file that is not valid UTF-8 hashes by its raw bytes, so a corrupt copy never
  matches a valid one. Earlier installs recorded `1.0.0`-style raw-byte versions, which are not comparable.
  F-05 is delivered with fixture tests; the live check is tracked in the roadmap step 7 checklist.
```

**2c.** Insert before `### Limits`:

```markdown
### Packaged collector update and restore

`kordrun init|update|rollback` (see [USER_WORKFLOWS.md](USER_WORKFLOWS.md#packaged-command-line)) install and
switch the managed collector from the release tarball (Windows). The installer first checks the source files against
the release manifest (`content-changed`), stages and verifies `app.new`, disables the managed task, stops the
running instance and verifies the stop, writes `install.previous.json`, renames `app` to `app.old` and `app.new`
to `app`, replaces `install.json`, recreates and starts the task, and waits for health. Only then does it remove the
marker and `app.old`. A failed step or an unhealthy start restores the previous copy and task (the CLI exits 5);
if the restore fails the marker is kept and `kordrun recover` retries (exit 6). A crash mid-switch is reconciled by
`kordrun recover` from the marker. Data and registrations are never touched. `kordrun remove` keeps the data
directory.

At supervisor start the files in `app/` are hashed and compared with the version in `install.json`. A difference
or a missing file makes it refuse to start and log `version-mismatch`; `kordrun status` and `doctor` report
`content-changed`. A reinstall is needed; the code confirms only `kordrun remove` followed by `kordrun init`, not a
shorter path.

Limits: the switch stops the collector, so events sent during the stop and restart window may be lost; a
legacy-named task (`Dayflow\TokenCollector`, `DayflowTokenCollector`) is refused, not replaced; Linux has no managed
service (step 9); an update on a real account and on a running service has not been run live (roadmap step 7
checklist).
```

---

## 3. `docs/WORKFLOW_PLATFORM_ROADMAP.md`

**3a. Header (line 4).** Replace
```
Next: close the pending step 5 and step 6 gates, then step 7. The project config name
```
with
```
Step 7 (task 2026-12-07-step7-cli-collector-packaging): the release tarball, the `kordrun` command (init, status, doctor, update, rollback, remove, recover, service, project, report, telemetry), the compatibility checks, the F-05 collector identity and the collector switch with restore are implemented and fixture-tested; live acceptance is pending in the step 7 checklist and hosted CI is reported in the pull request. Next: close the pending step 5, 6 and 7 gates, then step 8. The project config name
```
(Keep the rest of the line.)

**3b. Step 6 progress (line 104).** Replace
```
*Not delivered:* automatic upgrade and rollback, and command-line and collector packaging (step 7); npm publication (not planned).
```
with
```
*Not delivered by step 6:* automatic upgrade and rollback, and command-line and collector packaging (added by step 7 below); npm publication (not planned).
```

**3c.** After the step 7 paragraph (ending `...must also update the running service safely.`) insert:

```markdown
   *Progress (task 2026-12-07-step7-cli-collector-packaging).* Implemented with fixture tests: `npm run release:pack` builds a deterministic private tarball (`<base>.r<hash12>`, a `kordrun-release.json` manifest with per-file hashes and a sidecar); a tarball reader and verifier; the `kordrun` command (`version`, `verify`, `check`, `init`, `status`, `doctor`, `update`, `rollback`, `remove`, `recover`, `service`, `project`, `report`, `telemetry`) with documented exit codes; compatibility checks; replacement and restore of the managed plugin; the F-05 collector identity (`1.1.0+<hash12>`) with `version-mismatch`; a collector switch with restore and crash recovery; and a guard for isolated trials (`KORDRUN_REQUIRE_OVERRIDES=1`). Usage is in [USER_WORKFLOWS.md](USER_WORKFLOWS.md#packaged-command-line) and [AGENT_AUDIT.md](AGENT_AUDIT.md#packaged-collector-update-and-restore). *Not delivered:* a Linux service (step 9), permission profiles and settings management (step 8), the Dayflow and second-project migration (step 10), PostgreSQL (steps 11-13), replacing an existing legacy-named collector or schema 1 plugin on a real account, and npm publication (not planned). The committed snapshot cannot contain its own hosted CI results.

   **Step 7 checklist.** Status values: `delivered (fixture-tested)`, `delivered (live-checked)`, `delivered (docs-reviewed)`, `pending: <exact gate>`. Live means a command run on the owner's machine against the frozen candidate, as stated in the row; evidence files are in the [task directory](tasks/2026-12-07-step7-cli-collector-packaging/evidence/). Fixture rows assume the named tests pass at the snapshot.

   | # | Open item | Implementation | Acceptance check | Fixture / live | Status |
   | --- | --- | --- | --- | --- | --- |
   | 1 | Deterministic release tarball and sidecar | `scripts/release-pack.mjs`, `tools/cli/release.mjs`; version `<base>.r<hash12>`; offline, script-free pack | `tests/release.test.mjs`, `tests/package.test.mjs` | Fixture | delivered (fixture-tested) |
   | 2 | Tarball reading and verification, no network | `tools/cli/tar.mjs`, `verify`, `check` | `tests/tar-reader.test.mjs` | Fixture | delivered (fixture-tested) |
   | 3 | Windows/Linux `release_hash` identity | Staged text normalized to LF without BOM | Same `release_hash` from a fresh clone on Windows and WSL2 | Live | pending: acceptance run |
   | 4 | Version compatibility checks | `tools/cli/compat.mjs` (Node, audit layout, management schema, collector schema) | `tests/compat.test.mjs` | Fixture | delivered (fixture-tested) |
   | 5 | F-05 collector identity | `COLLECTOR_APP_FILES`, `collectorVersion`, `version-mismatch` at start | `tests/collector-version.test.mjs` | Fixture. Live: LF and CRLF copies give one version, an edited file is refused | delivered (fixture-tested); live: pending: acceptance run |
   | 6 | Plugin replace, restore and removal | `replacePlugin`, `restorePlugin`, `removePlugin` in `scripts/plugin-package.mjs` | `tests/plugin-replace.test.mjs` | Fixture | delivered (fixture-tested) |
   | 7 | Collector switch with restore and crash recovery | `installCollector` marker `install.previous.json`, `restoreInterruptedSwitch` | `tests/collector-upgrade.test.mjs` | Fixture | delivered (fixture-tested) |
   | 8 | init, update, rollback, remove, recover, status, doctor | `tools/cli/lifecycle.mjs`, `state.mjs`; retains the current and two previous releases | `tests/kordrun-cli.test.mjs`, `tests/kordrun-recovery.test.mjs` | Fixture | delivered (fixture-tested) |
   | 9 | Isolated-trial guard | Default homes, ports 4319/4320 and task names refused under `KORDRUN_REQUIRE_OVERRIDES=1` | `tests/kordrun-guard.test.mjs` | Fixture | delivered (fixture-tested) |
   | 10 | Service, project, report and telemetry commands | `service`, `project`, `report`, `telemetry` over the collector and runtime | `tests/kordrun-cli.test.mjs` | Fixture | delivered (fixture-tested) |
   | 11 | Linux has no service | Exit 7 for the collector; plugin-only `--no-collector` | `tests/kordrun-cli.test.mjs` | Fixture. Linux service is step 9 | delivered (fixture-tested); service: pending: roadmap step 9 |
   | 12 | Real `npm install -g --offline` of the tarball, `kordrun` on PATH | Isolated npm prefix | `init` to `remove` with the installed command | Live | pending: acceptance run |
   | 13 | Windows isolated trial: init, update to a second release, rollback, remove, with a real scheduled task | `DayflowTest-` task, free port, temporary homes | Healthy collector after each step; audit data kept; no real default touched | Live | pending: acceptance run |
   | 14 | Real-account refusal (legacy task, schema 1 plugin) | `collector-legacy-task`, `different-version` | Refused with nothing changed | Fixture. Live (read-only) | pending: acceptance run |
   | 15 | Docs and supported behavior | USER_WORKFLOWS "Packaged command line", AGENT_AUDIT, README, AGENTS.md, CLAUDE.md | Documentation review | Docs review | pending: documentation review |
   | 16 | Hosted CI on the final head | Release build step in `workflow-tools.yml` (equal `release_hash` on both jobs) | Required Linux and Windows checks | Hosted: reported in the pull request | pending: required Linux and Windows checks with a `release_hash` equal on both jobs on the final PR head (reported in the pull request) |
```

**3d. F-05 row.** Replace the last cell of the F-05 row (the "Acceptance evidence" text) with its original text followed by:
```
 Status: implemented in step 7 (`1.1.0+<hash12>` over canonical text; a missing file is refused, a non-UTF-8 file hashes by raw bytes; `version-mismatch` at start), fixture-tested in `tests/collector-version.test.mjs`; the live line-ending and edited-file check is pending: acceptance run (step 7 checklist row 5).
```

**3e.** Step 5 "Not delivered" paragraph (line 71): left as historical; optionally add `(step 7 now covers installer and collector packaging)`.

---

## 4. `README.md`

Replace lines 17-18 (from `Full YAML parsing of workflow files, automatic plugin upgrade ...` to `... tracked in the step 6 checklist of the roadmap.`) with:
```
Full YAML parsing of workflow files, the permissions rollout (step 8), a Linux service (step 9), the second-project pilot (step 10) and PostgreSQL (steps 11-13) remain unimplemented in their later roadmap stages. Plugin artifact build, verification and install by path are implemented and fixture-tested; their live acceptance is tracked in the step 6 checklist of the roadmap. The packaged `kordrun` command (release tarball from `npm run release:pack`; init, update, rollback, remove, recover, status, doctor, service, project, report, telemetry) and the F-05 collector identity are implemented and fixture-tested; its live acceptance is pending in the step 7 checklist, and hosted CI results are in the pull request.
```
Append after line 40 (`remains local, with no npm publication or hosted package release.`):
```
The release tarball (`npm run release:pack`, installed with `npm install -g --offline <tgz>`) and the `kordrun`
command are described in [USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md#packaged-command-line). The Windows collector
service is managed by it; Linux has no service yet (step 9). npm publication is not planned.
```

## 5. `AGENTS.md` and `CLAUDE.md` (change together)

**AGENTS.md** line 20: replace `automatic plugin upgrade and rollback, collector packaging and live service upgrade belong to later work.` with:
```
the packaged kordrun command (release tarball, init, update, rollback, remove, recover, collector switch with restore, F-05 collector identity) is fixture-tested, with live acceptance pending in the roadmap step 7 checklist. Permission profiles (step 8), a Linux service (step 9), the migration and pilot (step 10), PostgreSQL (steps 11-13) and npm publication (not planned) are not delivered.
```

**CLAUDE.md**: replace `automatic plugin upgrade and rollback, collector packaging and live service upgrade are not delivered.` with:
```
the packaged kordrun command (tarball from npm run release:pack; init, update, rollback, remove, recover, collector switch with restore) is fixture-tested, with live acceptance pending in the roadmap step 7 checklist. Permission profiles (step 8), a Linux service (step 9), migration (step 10), PostgreSQL (steps 11-13) and npm publication (not planned) are not delivered.
```
Also in CLAUDE.md, change `installer automation... ` is not present; leave other sentences. The `docs/CONFIG_LOADER.md` sentence in CLAUDE.md stays unchanged.

---

**Notes for the coordinator**
- The "(fixture-tested)" statuses assume `npm run check` passes at S1. Confirm that before merging the patch.
- Each row marked `pending: acceptance run` needs an evidence link added after the runs.
- Line-break-sensitive edits (1d, README lines 17-18) should be re-checked against the file when applied.
- The AGENTS.md and CLAUDE.md sentences are worded the same way on purpose.

Files proposed to change: docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, README.md, AGENTS.md, CLAUDE.md.
