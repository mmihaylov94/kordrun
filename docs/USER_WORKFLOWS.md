# User-level Claude workflows

Kordrun supplies `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` through a personal Claude Code plugin.
The source is in `plugin/`; the installed snapshot includes shared tools. Projects keep their own
instructions, checks and task records. The inactive Dayflow templates remain provenance/reference.

## Install locally

Requires Node 22+, Git and a native Claude Code version supporting skills-directory plugins and
exec-form hooks. No npm account or publication is needed. See "Supported versions" below for what has
and has not been observed.

Build, verify and install the plugin artifact from a Kordrun checkout or from the private archive
(`npm run pack:local`). Verify and install run from one of those two places; the installed plugin does
not depend on the source tree.

```sh
npm run check
npm run plugin:build
npm run plugin:verify -- <artifact-dir>
npm run plugin:install -- --artifact <artifact-dir>
```

`plugin:build` writes `dist/claude-plugin/<digest>` and prints one JSON line with `destination`,
`version`, `digest`, `source_hash` and `file_count`. The version is the base version plus the first 12
characters of the content digest. Text is hashed with LF line endings and no BOM, so the identity does
not depend on the checkout's line endings (see "Supported versions" for the observed Windows/Linux check).
`plugin:verify` prints `version`, `source_hash`, `file_count` and `install_record_sha256`. It recomputes
the digest from the stored files and refuses an artifact that was edited, even when its hash records
were patched. `plugin:install -- --artifact` installs only a verified artifact. Without `--artifact`,
`plugin:install` builds from the checkout first.

The Claude directory is chosen in this order: `--config-home <absolute-directory>`, then
`CLAUDE_CONFIG_DIR`, then `~/.claude`. A relative or empty value is refused (`config-home-relative`).
Installation creates `skills/kordrun/` in that directory and preserves unrelated files and settings; no
global permissions, telemetry or memory setting changes. The install prints one JSON line with `target`,
`version`, `source_hash`, `unchanged`, `config_home_source` (`flag`, `CLAUDE_CONFIG_DIR` or `default`)
and `leftover_staging` (see "Upgrade and recovery").

An identical installed copy is a no-op (`unchanged: true`). Anything else that already exists is refused
without any change; see "Upgrade and recovery". The plugin installer never upgrades by itself; the packaged
command line ("Packaged command line") switches releases and can roll them back.

Start a fresh Claude Code conversation in the terminal or VS Code, or use `/reload-plugins` to refresh
plugin discovery. New tasks use a fresh conversation; follow-ups retain/resume the original one. Check `claude plugin list --json` and
`claude plugin details kordrun@skills-dir`. All three entrypoints should be listed. Local installations
are per computer/user; the Linux VM needs its own installation. Cloud sessions do not use this folder.

To stop loading it, use `claude plugin disable kordrun@skills-dir`. Keep its source and task records.

### Supported versions

Recorded from live evidence in task 2026-12-07-step6-claude-plugin-packaging; nothing outside this list is
claimed.

- Terminal Claude Code CLI: 2.1.337 (Windows 11).
- VS Code 1.149.0 with the extension `anthropic.claude-code` 2.1.337 (win32-x64); its bundled CLI is
  also 2.1.337. The terminal CLI and the bundled CLI are separate binaries and can differ after updates.
- Node: 22 or newer (CI uses Node 22). Observed: Node 26.13.1 on Windows 11 and Node 22.23.5 on WSL2
  Ubuntu.
- Windows 11: the live runs below passed with plugin `0.2.0-dev.0.d2f83c14b7b2`
  ([evidence](https://github.com/mmihaylov94/kordrun/tree/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-07-step6-claude-plugin-packaging/evidence)); isolation deviations are in
  roadmap step 6 row 12. Terminal (print mode, prompt argument): fresh `/kordrun:bug` with an interrupted
  dispatch and `/kordrun:follow-up` in the same session and in a fresh session, loaded from the installed
  copy with `--plugin-dir` (`kordrun@inline`); `/kordrun:task` startup through the user-scope install
  alone (`kordrun@skills-dir`). VS Code: fresh `/kordrun:task` through the user-scope install, with the
  command and multiline request pasted as one message. Not exercised: an interactive terminal paste,
  `/kordrun:bug` and `/kordrun:follow-up` in VS Code.
- Linux (WSL2 Ubuntu): the artifact identity matched the Windows build, the Windows-built artifact
  verified and installed, and `npm run check` passed. No live Claude session was run on Linux. Hosted
  ubuntu-24.04 and windows results are reported in the pull request.

Earlier discovery was verified with Claude Code 2.1.334.

## Upgrade and recovery

The installer never overwrites, merges or deletes an existing `skills/kordrun` folder. Each refusal is one
line on stderr, `kordrun-plugin: <reason>: <sentence>`, with exit status 1. A refused install changes no
existing file. What it can leave behind is its own staging folder, when the staged copy fails its final
check or the final step refuses a collision, and, in the rare cases described under "Interrupted install"
and "Concurrent installs", the folder it created for itself at `skills/kordrun`, either empty or with whatever
another process wrote into it.

| Existing state | Result |
| --- | --- |
| `skills/kordrun` identical to the candidate | No-op, `unchanged: true` |
| `skills/kordrun` edited, with an extra or missing file, a link inside it, or a forged record (`content-changed`, `unowned-files`, `missing-files`, `identity-mismatch`, `metadata-invalid`) | Refused |
| `skills/kordrun` not installed by Kordrun (`not-managed`) | Refused |
| `skills/kordrun` is itself a link or junction (`link-target`) | Refused |
| `skills/kordrun` is a different version (`different-version`) | Refused |
| `skills/kordrun` is a legacy schema 1 install, for example `0.2.0-dev.0.2c26b796b737` | Refused as `different-version` |
| The Claude directory or `skills` is a file, or a link to a missing folder (`not-managed`) | Refused |
| `skills/kordrun` appeared while the install was being staged, for example from a second install (`install-collision`) | Refused; whatever is at `skills/kordrun` is left unchanged, and the verified staging folder is kept and named |

Links above `skills/kordrun` (for example a linked Claude directory or `skills` folder) are followed; a
link at `skills/kordrun` itself is refused. A `skills` folder on a different drive or file system from the
Claude directory is refused (`not-managed`), because the staged copy is moved into place with a rename.

**Trust.** `verify` proves that an artifact is consistent with itself, not where it came from. Compare its
`source_hash` with a trusted value, such as the hosted CI line
`Kordrun plugin artifact: version=<version> source_hash=<64hex>`.

**Manual upgrade.** The installer will not replace an installed copy, so make the move yourself:

1. Finish or stop running Kordrun tasks; open sessions keep the copy they loaded until they reload.
2. Move the old `skills/kordrun` folder out of `skills/` (for example to a backup folder outside the Claude
   directory). This keeps it; do not delete it.
3. Run `npm run plugin:install -- --artifact <artifact-dir>`.
4. Run `npm run plugin:verify -- <claude-dir>/skills/kordrun` on the installed copy, then check
   `claude plugin list --json`.
5. Start a new Claude Code session or use `/reload-plugins`.

The plugin ID stays `kordrun@skills-dir`. If you disabled it earlier, run
`claude plugin enable kordrun@skills-dir`.

**Rollback.** Move the new folder out of `skills/`, move the old one back and reload.

**Interrupted install.** A `.kordrun-install-<uuid>` folder in the Claude directory is left by an install
that stopped. It does not block a new install. The installer reports it (`leftover_staging` and a stderr
warning, exit 0) and never deletes it. Remove it manually once no install is running. An install stopped
in the instant of its final step on Linux can also leave an empty `skills/kordrun` folder. Later installs
refuse it as `not-managed`. Remove that empty folder by hand once no install is running.

**Edited build output.** A folder under `dist/claude-plugin/<digest>` that was edited fails `verify`.
Delete it and run `npm run plugin:build` again.

**Concurrent installs.** The final step publishes `skills/kordrun` atomically and refuses an existing folder,
including one created a moment earlier by another install or process (`install-collision`). On Linux (and
other POSIX systems, such as macOS, which are untested) the installer first creates `skills/kordrun` itself,
which fails if anything is already there, and then moves the verified staging folder over its own empty
folder. On Windows the move itself refuses an existing folder. A folder that appeared is never written,
moved or re-permissioned. If another process writes into the installer's own new folder before the move,
that folder is also refused as `install-collision` and left in place with what was written. Check what
created `skills/kordrun`, then remove the kept staging folder once no install is running. A second install
that starts while the first is publishing may instead be refused as `not-managed`, because it finds the
first install's empty folder; this is equally safe. Known limit: on POSIX systems, a process that deletes
the installer's own new folder and puts its own empty folder there between its creation and the move could
still have that folder replaced; Node offers no rename that refuses a destination directly.

Upgrade and rollback of a whole Kordrun release (plugin and collector together) are done by the packaged
command line, see "Packaged command line". The manual steps above remain for a plugin installed with
`plugin:install`.

## Packaged command line

`kordrun` is a private, locally installed command (npm-format tarball, never published; `private: true`).
The [private bundle](RELEASE.md) pairs this client with a separate server archive.
Use [Codex setup](PROVIDERS.md#set-up-codex-with-the-packaged-client), Claude setup below,
or both. Their activation and removal are independent.
For an upgrade or rollback including the CLI, follow the
[offline client guide](RELEASE.md#manage-an-offline-client). For an existing installation with active providers,
use these Windows CMD commands with the trusted inputs from that guide.

```bat
kordrun client plan --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
kordrun client apply --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
kordrun client status --json
```

Choose `--providers claude`, `codex` or `both` on initial setup. The collector needs
explicit `--collector` with Claude. Keep the original management and provider homes.
The client journal records the switch under the management home. After a failure
use `kordrun client recover` to finish it, or use the separate trusted bootstrap
with `--prefix` when the launcher is unavailable. Use `kordrun client rollback`
to switch all selected components back. Restart the affected clients.

**Independent Claude commands** below keep their existing behavior.

One client release contains the CLI, the shared tools, the plugin artifact and the collector. `kordrun init` installs
the plugin (and on Windows the collector service) from it; `kordrun update` and `kordrun rollback` switch both
together, and restore the previous release when a step fails. It needs Node 22+ and works without a Dayflow
checkout. A checkout or a `pack:local` archive has no `kordrun-release.json`: it reports `released: false` and
cannot run the Claude release lifecycle. Codex also supports setup from source. Live results are recorded in the roadmap step 7 checklist, hosted CI results in
the pull request.

**Build and verify the tarball** (from a Kordrun checkout):

```sh
npm run release:pack
```

This writes `dist/kordrun-<version>.tgz` and `dist/kordrun-<version>.tgz.json` and prints one JSON line. The
version is `<base>.r<first 12 characters of release_hash>`. The `release_hash` covers the packed files, the
compatibility data and the collector version. The sidecar holds `tarball_sha256`, `release_hash`,
`plugin_source_hash` and `collector_version`. Compare the file hash with the sidecar:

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
The sidecar and a check without an expected hash prove only that a tarball is consistent with itself, not where it
came from: a tarball edited and re-hashed consistently passes. Pass the trusted `release_hash` (`--release-hash`)
to refuse it (`release-mismatch`). There is no signature and the CI line belongs to a pull request head.

**First install and setup.** The tarball can be checked before it is installed only with an existing `kordrun`;
for a first install authenticate the exact archive SHA-256 independently before npm, then verify the installed package. A sidecar alone is insufficient.

```powershell
npm install -g --offline --ignore-scripts dist\kordrun-<version>.tgz
kordrun verify --release-hash <release_hash from the CI line>
kordrun init --tarball dist\kordrun-<version>.tgz
kordrun init --tarball dist\kordrun-<version>.tgz --telemetry
```

Run only one of the two `init` lines. `--tarball` keeps the tarball so rollback can print a restore command.
Telemetry is an opt-in (`--telemetry`, or later `kordrun telemetry setup|revert|status [--settings F]`); `init`
without it never edits Claude settings. `init` is repeatable and finishes an interrupted setup. Options: `--home`,
`--config-home`, `--install-dir`, `--data-dir`, `--port` (default 4320 on Windows and 4321 in WSL), `--task-name`, `--no-collector`,
`--settings`, `--wait-seconds`. An install directory inside the Kordrun home is allowed (the default
layout). `init` refuses one that equals or contains the home, or the home's `installation.json`, `kordrun.lock` or
`releases/` or lies inside `releases/` (the release store is pruned), and one that overlaps the data
directory or the Claude directory in either direction (`collector-location-overlap`). `check` and a first `init` also refuse a collector install
directory that exists, is not managed by this installation and is not empty (`collector-dir-not-empty`, exit 1,
nothing changed); one that holds `install.json` or an `app` folder is refused as `collector-unmanaged` (a file or link named `app` is refused as `collector-dir-not-empty`). An interrupted setup
of this installation stays recoverable. Then fully restart
Claude and VS Code.

Daily use:

```sh
kordrun status                      # installation, plugin, collector, integrity (read-only)
kordrun doctor                      # status plus compatibility, retained releases and lock checks
kordrun project register <repo>     # also: unregister [path], list [--data-dir D]
kordrun report docs/tasks/<task-id> # run inside the repository; takes no --data-dir
kordrun service start               # also: stop, status (Windows and WSL2)
kordrun sync-launcher status        # scheduled central audit sync monitor (Windows; see AUDIT_BACKEND.md)
```

**Update, rollback, recovery, removal.** Before installing a new tarball, check it with the `kordrun` that is
installed. `check` is read-only: it verifies the tarball and inspects the plugin and the collector against it as
`update` (or, with no installation, `init`) would, including the audit-hook check, and writes nothing. It does not unpack and compare a prebuilt plugin: it binds the plugin sources through
`release_hash` (pass the trusted value). `init` and `update` rebuild the plugin from those sources and refuse a
mismatch before any managed change.

```sh
kordrun check <new.tgz> --release-hash <release_hash from the CI line>
npm install -g --offline --ignore-scripts <new.tgz>
kordrun update --tarball <new.tgz>
kordrun rollback                    # to the previous release; or: kordrun rollback --to <version>
kordrun recover                     # finish or undo an interrupted init, update, rollback or remove
kordrun remove
npm uninstall -g kordrun
```

`check` also takes `--sha256 <hex>` and, for a machine without an installation, the location flags of `init`
(`--config-home`, `--install-dir`, `--data-dir`, `--port`, `--task-name`, `--no-collector`). Under the trial guard
(below), a `check` without `--task-name` and `--port` skips those two checks and warns `check-partial`.
`kordrun verify --tarball <tgz> [--sha256 <hex>] [--release-hash <hex>]` verifies a tarball without inspecting
the installation.

`update` applies the release of the `kordrun` that runs it, so install the new tarball with `npm install -g`
first. It refuses an older CLI (`use-rollback`) and nothing changes. The current and two previous releases are
retained. `rollback` switches the plugin and collector back but cannot reinstall the old CLI itself: it prints
the command to restore it, `npm install -g --offline --ignore-scripts "<retained tarball>"`, only when the release was staged with
`--tarball`; otherwise it warns `no-retained-tarball` and you reinstall that release from your own copy. Until you
do, `status` warns that the CLI differs from the active release. When `update` fails and restores the previous
release it exits 5 and prints the same command. If the collector step throws, the previous collector is verified:
healthy gives exit 5, otherwise exit 6 with the interrupted record kept, and `kordrun recover` retries. Restores
wait up to 30 seconds for health, whatever `--wait-seconds` says. `remove` deletes the managed plugin copy, collector task,
the collector's own entries in the install directory (`app`, `app.new`, `app.old`, `app.failed`, `install.json`,
`install.previous.json` and Kordrun's temporary files) and the release store, and keeps the audit data
(`data-kept`). It removes the install directory only if it is empty afterward; unrelated entries are kept and the
directory with them. A linked install directory (symbolic link or junction) is never removed: its owned entries go
and the link stays. The warning `collector-dir-kept` is shown whenever the directory is left in place (unrelated
entries remain, or it cannot be removed because it is a link or still in use); the collector is still reported removed. Then run `npm uninstall -g kordrun`.
Health waits make one final probe after their deadline, and `status` retries a missed probe once, so a loaded
machine is less likely to report a healthy collector as stopped. The `kordrun` command's health probe timeouts count
only time during which the CLI process was responsive, so a collector that holds its own port is no longer reported as
a port conflict only because the CLI process itself stalled (heavy I/O, a suspended laptop or VM). If the collector
also stalls, the probe can still time out. Limitations: the `/control/stop` request keeps the collector's 3-second
wall-clock timeout whenever `kordrun` stops the collector (for example `update`, `rollback`, `remove`, `recover`
or `service stop`). If that request is missed during a stall, the stop falls back, after its wait, to a verified stop
of the collector's supervisor process; a process that cannot be verified is not stopped, and the stop is reported as
failed. The standalone
collector's own probes also keep wall-clock timeouts: its `status` and `main` commands when run directly
(`node <install>/app/collector.mjs ...`) and its startup port check. Both stay until a future, deliberate collector
release, because changing them changes the collector identity.

**Exit codes.** 0 ok; 1 refused, nothing changed; 2 usage (including a flag the command does not accept); 3 not
installed; 4 installed but the collector is not healthy, or `init` installed the plugin but the collector part
failed (outcome `installed`; run `kordrun init` again); 5 failed and the previous release was restored; 6 restore
failed (run `kordrun recover`), which also covers a first `init` whose collector install threw (outcome
`restore-failed`, collector state `install-failed`); 7 unsupported platform. `--json` prints one result object instead of text.
Messages replace absolute paths with `<path>`; only a `next` line may print a path.

**A collector switch record that is not a file.** If `install.previous.json` in the collector install folder is a
folder or a link, `init`, `update`, `rollback`, `recover` and `check` refuse (`marker-not-file`, exit 1) and
nothing changes. `remove` and the other changing commands refuse the same way only when they first have to recover
a pending record. `status` warns, `doctor` counts it as a problem, and `next` prints the manual step: remove it by hand
once you have checked it, then run the command again.

**Audit store of a plugin-only installation.** With `--no-collector` there is no collector data directory, so
`check`, `init`, `update`, `rollback` and `doctor` check the audit store the plugin runtime uses: `--data-dir`
(`check` and `init` only), otherwise `KORDRUN_AUDIT_HOME`, then `DAYFLOW_AUDIT_HOME`, the machine-local file or the
default. `--data-dir` on `check` or `init --no-collector` checks that store, but later commands and the plugin
runtime resolve the store from the environment, so pass the same store both ways. An unsupported
layout is refused as `incompatible-audit-layout`, and a store that cannot be resolved (for example
`KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` naming different stores) as `audit-store-unresolved`; both exit 1
with nothing changed (`doctor` reports them as problems). With a pending record, such a store problem also blocks
`recover` and `remove` (exit 1, nothing changed) until it is fixed: an incompatible layout needs a CLI
release that supports that layout, and a resolution error needs the environment variables or the machine-local file
corrected. Under the trial guard with nothing set there is no
store to check.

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

**Windows and WSL2.** Run the package command in the environment where Claude runs. On Windows the collector uses Task Scheduler and listens on `127.0.0.1:4320` by default. In WSL2 it uses the systemd user service `kordrun-collector.service` and defaults to `127.0.0.1:4321`. In WSL, verify that `systemctl --user status` can reach the user manager before running `kordrun init`. For a fresh install, run `npm install -g --offline --ignore-scripts /absolute/path/to/kordrun-<version>.tgz` from WSL, then `kordrun init --tarball /absolute/path/to/kordrun-<version>.tgz --telemetry` if you want to enable capture. Keep `--telemetry` off if you manage Claude telemetry settings yourself.

The enabled WSL service starts when that user's systemd session starts. It is unavailable while the distribution is stopped and does not keep the distribution running. The WSL package refuses an existing service with the same name if Kordrun did not install it. Keep using that service until you can migrate it without splitting the audit store. Other POSIX environments support plugin-only installs with `--no-collector`.

**Capture status.** Run `kordrun status` or `kordrun service status` to check the local receiver. The status shows whether the collector answers health checks, batches since startup, and attributed and unattributed events in local storage. The batch count resets on restart. Attributed event counts are across registered projects and include audit events beyond token requests. Reports show token requests for a task. Central sync is listed as unconfigured until PostgreSQL ingestion is available.

Restart Claude or open a fresh session after `init`, `update`, `rollback` or `remove` so Claude loads the current plugin and telemetry settings. An update stops the collector briefly, and events sent during that window may be lost.

### Permission profile

`kordrun permissions` manages one owner-reviewed set of Claude permission rules in the **user-level** Claude
settings file (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`). It is a fixed list shipped
with the release (`tools/cli/permission-profile.v1.json`). It is not derived from `kordrun.config.json`
`commands`; configuration still grants nothing. Only `kordrun permissions apply` and `remove` write.
`init`, `update` and `rollback` never touch Claude permissions. Live results: see the roadmap step 8 checklist.

**What it contains.** The profile follows the owner's model, not a narrow allowlist:

- `allow`: the built-in tools run without approval, including a bare `Bash` and `PowerShell` (and `Read`, `Edit`,
  `Write`, `NotebookEdit`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `Skill`, `Agent`, `SendMessage`, `ToolSearch`,
  `TaskStop`, `Monitor`, the MCP resource tools, `mcp__claude-in-chrome` and `mcp__claude-vscode__getDiagnostics`).
  This is a deliberate owner decision. It is broader than "avoid broad shell approvals", and publishing is not
  generally outside automatic approval: `git push` runs without a prompt (observed live), and so does
  `gh pr create` under the bare `Bash` allow (not exercised live).
- `deny` (`git reset --hard` and `git clean -f` are denied by owner decision U-2): `ssh`, `scp`, `sftp`, `rsync`;
  `git reset --hard`, `git clean -f`, force or destructive `git push`
  forms, `git reflog expire|delete`, `git filter-branch|filter-repo`, `git gc --prune=now`; `rm -rf` of the root, a
  drive, the home folder or `.`/`..`, and the PowerShell equivalents; disk formatting and wiping
  (`mkfs`, `dd of=`, `shred`, `format`, `diskpart`, `cipher /w`, `Format-Volume` and similar); `npm publish`,
  `npm unpublish`, `gh repo delete`.
- `ask`: recursive deletes (`rm -r`, `Remove-Item -Recurse`, `rmdir /s`); commands that discard work
  (`git checkout --`, `git restore`, `git stash drop|clear`, `git branch -D`, forced `switch`/`worktree remove`);
  `gh release delete`, `gh issue delete`, `gh api -X DELETE`; registry deletion (`reg delete`, `Remove-ItemProperty`).

`kordrun permissions preview` shows every rule. Rules are text patterns (see the limits below).

**Commands.**

```sh
kordrun permissions status                         # read-only: target, owned rules, drift, managed policy, notes
kordrun permissions preview                        # exact plan; prints a plan hash and the next command
kordrun permissions apply --plan-hash <hash>       # writes only if nothing changed since the preview
kordrun permissions preview --remove               # plan for removing what Kordrun added
kordrun permissions remove [--plan-hash <hash>]    # the hash is optional for remove
kordrun permissions preview --settings <file>      # a different settings file (also for apply, remove, status)
```

```powershell
$env:CLAUDE_CONFIG_DIR = "C:\path\to\claude-config"   # the directory your Claude uses; unset means ~/.claude
```

`--config-home D` and `--home D` locate the installation. Without `--settings`, the target must be the file Claude
reads in this environment, or the command refuses (`config-home-mismatch`). With `--settings`, a file Claude does
not read by default is accepted with the warning `settings-not-default`: Claude uses it only when started with that
file. `preview` and `apply` need an installation (exit 3 otherwise); `status`, `remove` and `preview --remove`
need only the Kordrun home. `--json` lists everything. In text output, more than 10 rules that are already present
collapse into one count line.

**What apply and remove keep.** Only `permissions.allow`, `permissions.deny` and `permissions.ask` change. Every
other key, its order and every foreign rule stay. A rule that is already in the file before `apply` is recorded as
not owned and `remove` never deletes it. A rule you edit, move or delete after `apply` is reported as drifted
(`!` in the text output) and left alone, and a duplicated owned rule is reported and kept. Running `apply` again
adds back an owned rule you deleted after the earlier apply (`preview` shows it first); to keep it out, remove the
profile instead. A rule that conflicts with a rule in another list is reported, never changed. If a plan would
re-render the file, `preview` shows `reformat: true` (2-space indentation; a BOM and CRLF line ends are kept). A
file or empty list that `apply` created is deleted by `remove` when it is empty again. **Limit:** ownership is
recorded by list and exact rule text, so a rule you add later with exactly the same text in the same list as an
owned rule cannot be told apart from it. `remove` deletes it when it appears once. Ownership records are in
`<kordrun-home>/permissions/` and never in a repository.

**Repeatable.** `apply` on an already-applied file reports `unchanged`. After a release with a changed profile,
`status` shows `profile outdated`; run `preview` and `apply` again to add new rules and remove owned rules that
left the profile. `kordrun remove` keeps `<kordrun-home>/permissions/`, warns `permissions-records-kept` and
prints one `kordrun permissions remove --settings <target>` line per record. Run them before `npm uninstall -g
kordrun`; the rules stay in the Claude settings otherwise.

**Troubleshooting by reason code.** A refusal exits 1 (`plan-hash-required` is a usage error, exit 2). A refusal
changes nothing, except `record-not-finalized` (the settings file may already be updated) and a
`permissions-write-failed` whose message says the record may still be pending.

| Reason | Meaning and next step |
| --- | --- |
| `plan-hash-required` | `apply` needs `--plan-hash` from `preview`. |
| `plan-stale` | The settings file, record, profile or managed policy changed after the preview. Run `preview` again. |
| `settings-changed` | The settings file changed during the write; nothing was written. Preview again. |
| `record-not-finalized` | The settings file was updated (or needed no change), but the ownership record could not be finalized. Run `preview` and the command again to finish it. |
| `settings-invalid` | The settings file is not valid JSON, has comments or duplicate keys, a non-array rule list, is a link, or is over 1 MiB. It also covers a number Kordrun cannot rewrite exactly when it must re-render the file (detail `number-not-preserved`): edit the number or reformat the file, then preview. |
| `settings-dir-missing` | The folder of the settings file does not exist. Start Claude once with this configuration, or pass `--settings`. |
| `config-home-mismatch` | The resolved file is not the one Claude reads here. Set `CLAUDE_CONFIG_DIR` or pass `--settings`. |
| `kordrun-locked` | Check [the refusal's lock fields](RELEASE.md#diagnose-a-lock-refusal) for the scope, owner verdict and failure stage. Wait for live owners or check access for filesystem errors. |
| `config-home-relative` | `CLAUDE_CONFIG_DIR` is relative; set an absolute path, or pass `--settings`. |
| `settings-not-default` | Warning only: `--settings` names a file Claude reads only when launched with it. It also appears when `--settings` is used with a relative `CLAUDE_CONFIG_DIR`. |
| `record-invalid` | The ownership record is unreadable or invalid. Inspect `<kordrun-home>/permissions`. |
| `record-mismatch` | The record at this location belongs to another settings file. `status` shows its target. |
| `permissions-write-failed` | A file system error during `apply` or `remove`; nothing in the settings file changed. If the message says the record may still be pending, run `kordrun permissions status`, then preview again. |
| `permissions-io-failed` | A file system error while reading; only the error code is shown. Check access to the Claude settings folder and the Kordrun home. |
| `managed-rules-only` | Managed settings set `allowManagedPermissionRulesOnly`, so Claude ignores user-level rules. `apply` refuses. |
| `managed-unreadable` | A managed source could not be read: a managed file or registry value is not valid JSON or not a JSON object, a file is unreadable or over 1 MiB, or the Windows registry check failed (duplicate keys are read, the last wins). `apply` refuses; ask the administrator. |
| `permissions-records-elsewhere` | Warning: records exist for other settings files. Run `status --settings <target>` for each. |
| `permissions-record-misplaced` | Warning: a valid record whose file name does not match its target. It is never adopted or deleted; inspect `<kordrun-home>/permissions`. |
| `permissions-records-kept` | Warning from `kordrun remove`; see above. |
| `permissions-dir-kept` | Warning from `kordrun remove`: `<kordrun-home>/permissions` still holds files. |

**When Claude can still ask or refuse.** Packaged rules cannot guarantee that Claude never asks for approval. The
statements below are documented by Anthropic. Items marked *(live)* were also observed in the step 8 runs (Windows 11
and WSL2, `claude -p` only; no interactive prompt was observed). "Bare Bash allow" means the profile's `Bash` rule.

- `ask` rules *(live: a matching ask rule was refused under `-p`)*: deny is checked first, then ask, then allow, so a
  matching ask rule prompts even under a bare `Bash` allow; the profile's own ask rules rely on this
  (https://code.claude.com/docs/en/permissions).
- `deny` rules *(live)* block in every mode, and a deny at any level cannot be overridden by an allow at another
  (https://code.claude.com/docs/en/permissions, https://code.claude.com/docs/en/permission-modes).
- Protected paths (`.git`, `.claude`, `.vscode`, `.idea`, shell and git config files and similar) are prompted in
  `default` and `acceptEdits` mode and denied in `dontAsk` (permission-modes). The docs do not say that a bare
  `Bash` or `Edit` allow covers them.
- Managed policy outranks user settings. `allowManagedPermissionRulesOnly` makes user rules be ignored
  (https://code.claude.com/docs/en/managed-settings). Kordrun reads managed files and, on Windows, the registry
  sources. Server-managed settings are invisible to it.
- Stricter project, local or launch settings (`--disallowedTools`, `--settings`, `--permission-mode`) apply above
  or beside the user file (https://code.claude.com/docs/en/settings). Kordrun cannot see launch flags.
- `claude -p` *(live)* denies anything that would prompt (https://code.claude.com/docs/en/headless). In non-interactive
  runs an `ask` rule cannot prompt, so the action is refused like a deny.
- Commands over 10,000 characters always prompt, and unparseable commands and unquoted globs on write-capable
  flags can prompt (permissions). The docs do not say whether a bare `Bash` allow removes these prompts.
- `find` with `-exec`, `-delete`, `-rm` or `-fprint`, and `watch`, `setsid`, `ionice` and `flock`, prompt under a
  prefix rule (permissions). The docs do not say whether a bare `Bash` allow removes these prompts.
- Output redirection targets are checked against Edit rules and protected paths (permissions). The docs do not
  say how this interacts with a bare `Bash` allow.

**Text-pattern limit.** Bash and PowerShell rules match command text, not the program. Variants such as
`bash -c 'rm -rf ...'`, `/bin/rm`, or `powershell -Command ...` run through Bash are not matched by the deny and
ask patterns (permissions, "What a Bash rule doesn't match"). *(live: a wrapped `git clean -f` ran)* Use sandboxing
for enforcement that does not depend on the command text.

## Run and resume

Paste the command and the full request together as **one message**, in the CLI or VS Code:

```text
/kordrun:task
Implement the requested feature. Include requirements and acceptance criteria here.
```

Claude may load the skill itself when the pasted command reaches it as ordinary text. No separate
command submission, second prompt or nested session is needed. The workflow still requires an
explicit request to run it; merely mentioning it or asking an ordinary coding question does not
start the workflow. A new task needs a fresh conversation, but loading the skill for that same
request does not require clearing it again.

To continue an existing task with new instructions, paste this whole block in one message:

```text
/kordrun:follow-up docs/tasks/<existing-task>
Address these review findings on the recorded branch and update its existing PR: ...
```

Use the same original Claude conversation, or resume it if closed. Do not /clear for a follow-up.
Actual original agents are resumed when available, with compact handoffs and parallel independent
steps. A fresh-session fallback reconstructs context and records replacement agents explicitly.
The shorter flow uses a coordinator plan, relevant tests and independent review, plus unchanged
commit/current-head CI gates. It does not routinely repeat the planner/critic cycle.

The follow-up is appended under `<task-dir>/follow-ups/F001/` (`docs/tasks/<task-id>`, or
`<tasks.root>/<task-id>` when the project configures it); parent worker records remain
continuous. Cumulative metrics stay at the parent; optional round metrics are explicitly provisional
observed windows, not exact per-round attribution. See [follow-up protocol](../plugin/docs/FOLLOW_UP.md).
The task path can be omitted only when the current session identifies exactly one task. Merged work
needs a new linked task/branch/PR. The original prompt, task identity and earlier evidence are preserved.
Other supported forms:

```text
/kordrun:task Implement the configuration loader and validator described in the approved contract.
/kordrun:bug <reproduction steps and expected behavior>
/kordrun:task --branch feat/existing <new task on that branch>
/kordrun:task docs/tasks/<existing-feature-task>
```

The skill reads the current project's instructions and the installed shared protocol. It prepares
the ignored scratch directory (the configured one, or `.kordrun/`), starts a new branch unless one is explicitly supplied, and binds the actual
Claude session before delegation. A skill cannot erase conversation history; new unrelated tasks need a fresh conversation or /clear.
An existing record resumes its recorded workflow and branch. Unrelated work is never stashed/reset.

An explicit workflow invocation (lightweight or full route) authorizes its verified branch commit, push
and PR unless the request narrows delivery. All applicable current-head CI and manual gates govern
readiness. Never merge automatically. Default tool permissions still apply.

### Lightweight by default, full on request

`/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` run the lightweight route by default:

- feature: one implementer, who also writes focused tests and updates the affected docs, then the checks
  and an independent code reviewer who checks the change, its tests and its docs;
- bug: the bug investigator establishes the root cause first, one test writer writes the failing
  regression (or the reason it is impractical is recorded), then one implementer and an independent
  code reviewer.

For the full workflow (planner, plan critic, separate test writer and docs updater) add `--full` or ask
for it explicitly in the request:

```text
/kordrun:task --full
Implement the requested feature. Include requirements and acceptance criteria here.
```

The coordinator also escalates to full when a trigger applies (more than one implementer slice, an
unresolved material question, risk to audit records, gates, security, the configuration contract or a
public interface, two repair rounds used, or a design-level reviewer blocker) and records the trigger
code and reason. The route is an audit record per task and per follow-up, shown as `Route:` in the
task status; the recorder refuses full-route roles in a lightweight scope until an escalation is
recorded. Independent review, required CI, pending manual acceptance and the final outcome report are
the same on both routes. See [WORKFLOW.md, Routes](../plugin/docs/WORKFLOW.md). This behaviour is
fixture-tested, and one live Dayflow pilot was run (task 2026-12-09-lightweight-default-batched-bookkeeping, follow-up F001, evidence 008): the default lightweight route and a recorded ambiguity escalation, real Gradle and adb checks through `verify run`, and a real `ci wait`. One run each, under shared load; it is not a benchmark.

### Fewer bookkeeping calls

- **Batched records.** Events that are ready together are recorded with one `runtime record <task-dir>
  --input <batch.json>` call (`{"type": "batch", "batch_id": "B001", "events": [...]}`). Each event still
  becomes its own numbered, hashed record; nothing is written if any event is invalid, and retrying the
  same input is safe. A record or batch refused because another Kordrun command holds the task lock
  exits 3 `task-locked` with nothing written. See [AUDIT.md](../plugin/docs/AUDIT.md), Batched recording.
- **`verify run`** (version 2 configurations):
  `runtime verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>]
  [--context <file>] [--annotations <file>] [--timeout-minutes <n>] [--wait-minutes <n>] [--rerun --reason <text>]` selects the commands like
  `verify select`, executes only the `run` entries from the committed configuration one after another
  (per-command limit `expected_minutes` x3, otherwise `--timeout-minutes`, default 60), saves scrubbed output
  tails (the last 64 KiB per stream) with hashes of the raw output, writes schema 3 evidence and checks it.
  Its `status` is `recorded`, `resumed` (after an interruption only the remaining commands run),
  `already-verified` (unchanged passed evidence; nothing runs) or `changed-during-run` (files changed during
  the run; never passes). Exit 3 `failed-evidence-exists` refuses to repeat failed evidence for the same
  inputs without `--rerun --reason <text>`; exit 3 `shell-unavailable` means the declared shell (pwsh or powershell.exe;
  /bin/sh or Git Bash) is missing and nothing ran; exit 3 `run-in-progress` means another call still owns
  the task's run (its runner or command is alive, including while it publishes its evidence) or is being admitted
  (nothing ran; retry after it ends); exit 3 `run-status-unknown` (Windows) means
  the process listing failed, so that command is not provably stopped (nothing ran); while the Windows PowerShell
  `Get-CimInstance` listing keeps failing the task stays refused, with no override, until that listing works again.
  Two calls on one task are admitted one at a time through `evidence/verify-run.lock`, which is removed
  before any command runs: a call that meets another call's admission waits up to 60 s, then exits 3
  `run-in-progress` (`admission: true`); a lock left by an ended process is recovered. The owner keeps its claim
  until its evidence is published (under the same lock), so a call made after the last command but before publication
  also gets `run-in-progress`. Interrupting the runtime normally kills the
  running command, but a hard kill (for example closing the console on Windows) can leave it running until it
  ends. `abandoned_runs` lists only the interrupted runs this call abandoned (an abandoned run is never resumed or
  checked again). A signal during a command ends the runtime with 128 + the signal number (Ctrl+C gives 130,
  SIGTERM 143) after killing the command; rerun with the same inputs to resume. For device acceptance run it once, do the device runs on
  that evidence's fingerprint, then run it again with `--prior <first evidence> --annotations <file>`; it
  executes nothing only when both calls pass the same `--context <file>` with tool versions (otherwise the
  route reports `tools-unrecorded` and reruns the commands). Version 1 configurations keep `verify select` and
  `verify check` (`verify run` is exit 2 `usage.v2-only`); unconfigured projects run nothing
  (`configured: false`). Limitation: a stream that still looks machine-local after scrubbing is withheld
  (`<withheld: leak check>`); on Windows any drive path left in the output (for example a tool path under
  `C:\Program Files`) withholds the whole stream, so Gradle-style output may be withheld more often than
  expected. The exit status is still recorded. Scrubbing also turns the user name into `<user>` (every word
  `runner` on hosted GitHub runners) and redacts the values of environment variables named like KEY, TOKEN,
  SECRET or PASSWORD wherever they appear.
- **`ci wait`**: `runtime ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes 30]
  [--interval-seconds 60] [--settle-minutes 5] [--once]` polls read-only GitHub observations of the exact
  head, saves changed ones under `evidence/ci/NNN/` (`wait.json` last) and stops with an outcome:
  `ci-terminal`, `head-drift`, `pr-state`, `ci-failed`, `unverified`, `timeout`, `observation-failed`,
  `local-commit`, `invalid-bundle` or `precondition` (with `--once`, `pending` while CI runs and `observation-failed` when a PR or run read fails). Exit 0 means
  ready at `ready_observed_at`; exit 3 codes are `config-changed-unresolved`, `head-unavailable`,
  `base-branch-unknown`, `gh-parameter-invalid` (the repository slug or base branch fails the `gh` parameter
  checks) and `gh-unavailable`. The saved `gh` output is not scrubbed, as in the manual protocol. Intermediate polls do not check the verification evidence: their
  decision is `pending` with reason `verification-not-checked` and `verification_checked` is `false`; only the
  final evaluation (`ci-terminal`, or `--once`) checks it. It never writes records, marks the PR ready or merges,
  and also works for unconfigured tasks. The coordinator starts it in the background and makes no commits or pushes
  while it runs; immediately before `gh pr ready` it runs `ci wait ... --once` and marks ready only on
  `ready: true`.

Approval boundary: `verify run` executes the configured commands inside one runtime call. Claude
permission rules check that call, not each command inside it, so a broad allow rule for `node` or
`plugin-runtime.mjs` lets it run without a new prompt. Kordrun's permission profiles add no such rule.
Batched records, `verify run` and `ci wait` are fixture-tested only.

### Project skills and specialist agents

At scoping the coordinator runs `runtime routing <task-dir>` (read-only) and selects project skills and,
in configured projects, project specialist agents for the workers it dispatches. This is fixture-tested
only; there is no live Dayflow or Claude acceptance.

**Where Kordrun looks.** Only the repository root: `<repo>/.claude/skills/<name>/SKILL.md` and
`<repo>/.claude/agents/<name>.md`. Personal skills (`~/.claude/skills`), plugin skills and skills or agents
in nested directories are not considered.

**How skills are selected.** A root skill is eligible when it is committed (tracked in HEAD) and
unmodified, its frontmatter `name` equals its folder name, it has a `description`, and
`disable-model-invocation` is absent or `false`. A skill with `disable-model-invocation: true` is
manual-only: it is listed as excluded and never selected, so only you can invoke it. The key may be
written plain, `'quoted'` or `"quoted"`, with optional spaces before the colon, and the value `true`,
`True` or `TRUE` (or the same forms of `false`), optionally followed by a ` #` comment. Kordrun fails
closed: if it cannot determine the setting (for example a quoted value such as `"true"`, a value on the
next line, the key written twice or indented, or the setting named on another frontmatter line), the
skill is excluded as `manual-only-unparsed`. Write `disable-model-invocation: true` on one line at the
start of a frontmatter line to make a skill manual-only. Write the `description` on its key line or as
a `>`/`|` block; a plain description continued on indented lines below `description:` is not read, and a
description that YAML reads as null (`~`, `null`, a `# TODO` comment, nothing) or that starts with `[`,
`{`, `!`, `&` or `*` counts as missing, so the skill (or specialist agent) is excluded as
`description-missing`. Quote such text to keep it. `user-invocable:
false` only hides a skill from the slash menu and does not exclude it. Code decides eligibility; the
coordinator chooses which eligible skills fit each work item from their descriptions and the project's
AGENTS.md/CLAUDE.md. A translation task might get a `translate` skill, a copywriting task a
`copywriting` skill, and an unrelated task none. The worker's brief carries only each selected skill's
path and purpose; the worker reads the skill when it needs it and reports per skill whether it applied
it (recorded as worker-reported, not as proof). On resume and in follow-ups the recorded selection is
reused; a replacement that omits `agent` or `skills` inherits the worker's current ones, and a new worker
that omits them gets the built-in agent and no skills. The recorder checks that each selected skill is eligible, unchanged and that its path appears in
the brief. That the brief carries nothing more than the path and purpose is protocol only and is not
enforced.

**How to declare specialists** (configured projects, `schema_version: 2`). Commit the agent definition
`.claude/agents/<name>.md` (frontmatter `name: <name>`, a non-empty `description` written as for skills
above, and a `maxTurns` no higher than the role's `max_turns`) and declare it in `kordrun.config.json`:

```json
"agents": {
  "specialists": [
    { "agent": "android-ui", "roles": ["implementer"], "tags": ["compose", "ui"], "description": "Compose UI changes" }
  ]
}
```

`roles` are workflow roles (`implementer`, `test-writer`, `code-reviewer`, ...). `tags` (1 to 8) describe the
work the agent fits; the coordinator tags each work item from the declared tags, and the specialist with
the most matching tags (then declaration order) is selected. The loader refuses a duplicate entry, a name
starting with `kordrun`, more than 8 tags, and one entry that mixes writing roles with independent review
roles (`code-reviewer`, `plan-critic`). The logical role's profile (model and effort) is sent as for the
built-in agent. A specialist whose definition is missing, uncommitted, modified, misnamed, has no
(or a blank) `description`, or has a missing or higher `maxTurns` is not used, and the built-in `kordrun:<role>` agent fills the slot with a
recorded reason. Unconfigured projects always use the built-in agents. To move an existing worker to another agent, or back
to the built-in, run dispatch-profile with `--agent <name>` or `--agent kordrun:<role>`; it returns
`replacement-required` with a generated reason. A specialist fills an existing
slot: route limits (one implementer on the lightweight route), concurrency caps, repair limits and
independent review are unchanged. Status, ledger and report show the logical role, the actual agent,
the selected skills and what the worker reported applying. Contract: [section 17](WORKFLOW_CONFIG_CONTRACT.md#17-schema-version-2-project-specialist-agents).

**Test writer.** Routine tests in a lightweight feature stay with the implementer. A dedicated test writer
(full route, or a bug's failing regression) gets one compact brief: changed behavior, relevant files,
existing coverage and the scoped test command. Its default profile is Sonnet at medium effort (the shared
`test-writer` default in `tools/workflow/config-defaults.v1.json`). For harder work raise it in the project
file (`"agents": {"profiles": {"test-writer": {"effort": "high"}}}`, as the Dayflow example does) or for one task with a recorded user
instruction (`runtime override`, pointer `/agents/profiles/test-writer/effort`). Repairs resume the same
test-writer worker, bugs keep a failing-first regression where practical, and a check that already passed
on the same snapshot is reused (`verify run` reports `already-verified`) instead of being run again.
The shared default changed from high to medium. In-flight configured tasks pay a one-time cost: the next
`resume` appends one `config-resolution` naming the `shared` source, an existing test-writer worker whose
profile changes needs a replacement (dispatch-profile `replacement-required`), and earlier verification
evidence becomes stale and needs one re-run. In a project that sets the test-writer effort itself (like the Dayflow
example) the effective profile does not change, so no replacement follows; the resolution is still appended.

**Older runtimes.** These record fields need the minimum runtime below (one whose `runtime help` lists
`routing`). One record with them makes an older runtime refuse the whole task: resume, report,
dispatch-profile (`task-invalid`) and the hook's profile lookup. Upgrade every machine first.

## Configured and unconfigured projects

- Without `kordrun.config.json`: fixed defaults `origin`, its advertised default branch, `docs/tasks/`,
  `feat/` and `bug/`. Existing tasks resume unchanged and report "configuration not recorded".
- With a valid `kordrun.config.json` at the repository root, `prepare`, `start`, `resume`, `bind`,
  `record`, `report` and `fingerprint` use it ([CONFIG_LOADER.md](CONFIG_LOADER.md); the loader is in
  the installed artifact). Enforced: `repository.remote`, `default_branch`, `protected_branches`,
  `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` (tasks live at `<tasks.root>/<task-id>`;
  fingerprint excludes exactly that) and `tasks.scratch_dir`. An invalid file stops the command with
  diagnostics; there is no fallback to bootstrap defaults. `prepare`, `start`, `resume` and
  `bind`, and `record` for a configured task, also require the file to be committed and unmodified;
  the read-only `report` and `fingerprint` do not.
- `start` validates the configuration of the selected base/branch in a temporary detached worktree
  outside the repository before switching (a full checkout that runs the repository's post-checkout
  hook and filters; a failure there refuses start with nothing checked out). The worktree is removed
  by this run alone, never through a link and with no `git worktree prune`; if its cleanup fails or
  cannot be checked, start fails before the switch and prints the exact paths and scoped recovery
  commands. It also refuses a base
  that adds or removes the file, or whose enforced settings or `project.id` differ from the checkout's,
  even if its file is valid. A failure after the real switch writes no task files, rewinds nothing and
  prints the exact state and manual commands.
- Each configured task keeps raw launch arguments and immutable `config-resolution` records. `resume`
  re-resolves on every call and appends only when the project file or shared label changed; it stops on
  invalid or missing configuration, uncommitted file edits, identity conflicts, an edited `task.json`
  and an unsupported root move. A historical task adopts configuration at its first resume in a
  configured repository, with no backfill.
- Consumed after startup: for a configured task the test skill (`runtime verify context|select|check`)
  selects and renders the configured commands, verification rules, manual acceptance and docs as one
  line per shell-tool call (or, for version 2, executes them in one `verify run` call), and `verify check` validates the immutable `evidence/NNN-verification.json`
  (current or stale; verdict passed, failed, incomplete or review-only; content-delta reuse). A
  review-only verdict means no command ran and is never "verification passed". The commit skill uses
  `runtime delivery-context` (configured remote, default and protected branches, prefixes, repository
  slug and push/PR argv; a remote URL that does not name the configured slug stops delivery). The CI
  skill uses `runtime ci-readiness` over saved GitHub observations: all applicable checks on the exact
  head of an open PR, required set from rulesets and legacy protection, drift warnings, verification
  evidence, manual acceptance and earlier tasks' open items. Exit 3 means a precondition (run
  `resume`, or fetch the head). Capture `gh` output and manifests through the Bash tool or PowerShell 7
  (Windows PowerShell 5.1 redirection writes UTF-16). If the task edits `kordrun.config.json`, commit
  that change first so verification runs on the committed configuration. Unconfigured tasks use
  project guidance; `ci-readiness` also works for them.
- Agent profiles (configured tasks): before every `kordrun:` dispatch the coordinator runs
  `runtime dispatch-profile`, records the dispatch with its `profile_evidence`, and only then calls
  Agent or SendMessage. The configured model alias and effort are sent as Agent parameters. `max_turns`
  cannot be sent, so the installed definition's `maxTurns` applies when it is no higher than the
  configured cap (lower is a warning with the cap in effect recorded). A role is blocked when its
  configured model is a full ID or `inherit` that the installed definition does not declare exactly,
  or when the installed cap is higher than the configured one or cannot be read. A blocked role gets no
  dispatch and no record; a gate that needs it cannot pass. Remedy: change the committed
  configuration (for example set a sendable alias or a cap at or above the installed one) and
  `resume`, or install an updated plugin. Start and resume do not stop for a blocked role; they list
  it for clarification. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60)
  would be blocked, and the example file is unchanged. A changed model alias, effort, definition-supplied
  model or installed cap on a worker that would be resumed causes an automatic replacement with the
  generated reason. A worker whose last fresh dispatch has no `profile_evidence` (recorded before this
  change or before configuration was adopted) is also replaced once; expect that cost in in-flight
  configured tasks and older follow-ups. Environment overrides (`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`,
  `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL`) produce warnings only.
- Turn limit: in two live samples one turn was one model request. At the cap the Agent returns a
  partial result through its completion notification; no hook carries a turn count or stop reason, so
  record outcome `partial` and continue by resume. The cap applies per run: a resumed run and an
  automatic continuation were not refused by the earlier count. Whether a resumed run gets a full fresh
  budget was not exercised. That the Agent `model` parameter overrides a definition for kordrun agents
  is documented, not live-observed; whether a running session reloads a changed installed definition is
  not verified. The profile path is covered by fixture tests only.
- Task overrides: record a user instruction that changes the task (a lower cap, a model or effort change, extra
  verification, or `local-commit` delivery) with `runtime override <task-dir> --input <file>`; the command checks
  the quote against the instruction file and every later command re-applies it. An interrupted override is not
  applied; retrying records the next number. A lowered `max_turns` below the installed definition's cap blocks
  that role (the installed cap cannot be changed from the configuration). A local-commit task stops with
  "committed locally; CI not run; not ready" and never pushes or opens a PR.
- CI inventory: `runtime ci-readiness` derives the workflow files, names, applicability (a `push` trigger is
  decided against the task's head branch) and literal matrix checks from `.github/workflows` at the head. Add
  `decisions[]` to the bundle only for facts it reports undeterminable (applicability, a workflow `name` or a job's
  expected checks, each with a reason); an undecided fact keeps readiness unverified, and a bundle with the old
  `workflow_inventory` is refused.
- Machine-local settings (audit data directory, collector directory, Claude executable): flag, then the
  `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME`, `KORDRUN_CLAUDE_EXECUTABLE` variables, then the old `DAYFLOW_*`
  names (`DAYFLOW_CLAUDE_BIN` for the executable), then the machine-local file, then the default. The file is
  `%APPDATA%\Kordrun\machine.json` on Windows and `$XDG_CONFIG_HOME/kordrun/machine.json` (or
  `~/.config/kordrun/machine.json`) on Linux, or the absolute path in `KORDRUN_MACHINE_FILE`. It is JSON,
  `{"schema_version": 1, "audit_data_dir": ..., "collector_install_dir": ..., "claude_executable": ...}`, with absolute
  paths, outside every repository, never committed. If only the legacy store exists it keeps being used; both stores
  is an error; a resolved store that differs from an existing legacy one is refused so capture cannot split.
  Nothing is copied or moved and no service is installed or upgraded. A broken machine file at the default location
  stops hook capture even when `KORDRUN_AUDIT_HOME` is set (intended; it is always reported, never silent): fix or
  remove the file.
- The legacy `start-task.mjs` hands a configured repository to the runtime start; without the file it is unchanged.
- Not enforced or not migrated: the runtime executes configured commands only through `verify run` (committed
  version 2 argv); every other command only renders them; full YAML parsing of workflow files
  (undeterminable facts need decisions); installer automation outside the packaged command line and replacing
  an existing Dayflow collector. A repository must remove its legacy `agent-audit.mjs` hooks before Kordrun starts a task there. After
  that, only sessions bound to a task are retained; unbound sessions are deleted as unknown within 24 hours
  (accepted in the step 5 closeout). `report` refuses an existing user-store folder without `layout.json` (pre-existing).
  Hosted CI results belong to the pull request.
- A configured `scratch_dir` must already be ignored. Run `prepare` before `start`: it adds the
  `.kordrun/` fallback (unconfigured repositories) and the `.dayflow/` store to Git's local exclude
  file, and a prompt saved in `.kordrun/` earlier makes `start` report a dirty tree. No workflow copies
  or active configuration are added to the consuming repository.
- Repository-specific tools and manual acceptance come from its instructions, not inferred defaults.
- The Dayflow configuration lands through its own linked pull request after this runtime; the two-project pilot and the full plugin acceptance remain future roadmap acceptance (steps 6 and 10).

## Diagnostics and recovery

This section covers verification routes (configuration schema version 2), device acceptance evidence and progress
and stall detection. All of it is fixture-tested. No live Dayflow or Claude acceptance has been done.

### Minimum runtime and upgrade order

The minimum runtime is one whose `runtime help` lists `progress` and `verify select ... --prior`. The package
version is not bumped. Upgrade in this order:

1. Update the plugin and runtime on every machine that works on the project.
2. Only then commit a version 2 `kordrun.config.json`, write version 2 evidence or record `progress` records.

An older runtime refuses a version 2 configuration (`version.unsupported`, which stops start and resume) and
version 2 evidence (`evidence.schema-version`). It cannot read a task that contains `progress` or
`progress-state` records ("Unknown audit event type"), which breaks resume, render and report. There is no
rollback for such a task, so keep the newer runtime until the task is finished. Version 1 configurations and
evidence behave as before.

Route records, batched records (their `batch` envelope field) and schema 3 verification evidence from `verify run`
need a runtime whose `runtime help` lists `verify run` and `ci wait`. Once a task holds any of them, an older runtime
cannot read the whole task: resume, render, report and the token export refuse it. Install the newer plugin on every
machine before using these on a task; there is no rollback for such a task either.

The `repair-round` event, dispatch `repair_round` and `review_areas` fields, result `review_coverage` and the
stricter `verify run --rerun --reason` (verification coordination, issue #22) need a runtime whose `runtime help`
lists `verify focused`. One such record makes an older runtime fail verification for the whole task, and an older
runtime's `--rerun` without `--reason` is not refused. Install the newer plugin on every machine first; there is
no rollback for such a task.

Dispatch `agent` and `skills` fields and result `reported_application` (project skills and specialist agents)
need a runtime whose `runtime help` lists `routing`. One record with any of them makes an older runtime fail
verification for the whole task: resume, report, dispatch-profile (`task-invalid`) and the hook's profile lookup.
A version 2 configuration with `agents.specialists` is refused by a loader that predates it
(`schema.unknown-key`). Install the newer plugin on every machine first; there is no rollback for such a task.

### Reading the verification route (version 2 configurations)

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>]
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify check <task-dir> --evidence <file>

`--prior` and `--context` with a version 1 configuration are refused (`usage.v2-only`, exit 2).

`verify select` and `verify check` print `route`, `route_summary` and `explanations` (one fixed sentence per
reason code). Each selected command gets one action:

- **run**: the command must run. The printed run lines contain only `run` entries.
- **covered**: another selected command declares it in `covers` (transitively), and neither has extra arguments.
  Reasons: `covered-by-run`, `covered-by-reused`. The covering command must pass for the covered one to count.
  Without `covers`, nothing is collapsed, whatever the names say.
- **reused**: an earlier passing result is carried over. Reasons: `unchanged-snapshot`, `neutral-delta`,
  `reviewed-reuse`.

`route_summary` reads like `{run, covered, reused_automatic, reused_reviewed}`, for example "2 run, 2 covered,
0 reused". A non-empty route with no runs has verdict `passed`, never `review-only`.

Reasons for `run`: `no-prior`, `prior-not-passed`, `content-affecting`, `instruction-changed`,
`mode-or-link-changed`, `reads-neutral-paths`, `argv-changed`, `platform-changed`, `shell-changed`,
`config-sources-changed`, `tools-changed`, `tools-unrecorded` (the tool versions are missing on either side),
and `coverage-blocked-extra-args` (informational, beside the primary code).

`--prior <evidence>` is one task-relative `evidence/*.json`. It must pass full inspection and be version 2 for
automatic reuse. An invalid prior stops select with `prior.invalid` (exit 2). Automatic reuse needs all of:

- the earlier result is `passed`;
- argv, cwd and extra arguments are equal;
- platform, shell and configuration sources are equal;
- tool versions are recorded on both sides and equal;
- the only changes since the run are declared neutral paths (`verification.neutral_paths`);
- the change list is empty, if the command has `reads_neutral_paths: true`. This also applies through coverage:
  a covering command runs if it, or any command it covers, reads neutral paths.

Reuse follows chains back to where the command actually ran. Every prior hop counts toward a depth limit of 10,
not only hops that reused something, so a task with about 12 or more chained verify rounds must pick an earlier
prior or none (`evidence.reuse-depth`). `--context <file>` is `{"tools": {"<name>": "<version>"}}` (at most 50
entries). It records runner-reported tool versions, which automatic reuse needs.

Never-neutral paths can never be declared neutral: `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md` and `SKILL.md`
at any depth; `.claude`, `.claude-plugin` and `.github` folders; the root `kordrun.config.json`; `.gitattributes`,
`.gitignore`, `.gitmodules` and `.editorconfig`; manual-acceptance procedure files; and any mode, type or link
change. Matching is case-insensitive. Adding or removing a file is classified like a content change.

**Reviewed reuse.** In decisions version 2, `reuse_reviews: [{command_id, reviewer, rationale}]` can override only
`tools-unrecorded`, `content-affecting` and `reads-neutral-paths`. Any other reason is refused with
`decisions.reuse-review-not-allowed`, as is a review of an unselected or covered command or one with no prior. A
version 1 prior can be used only through a review.

`select` warns `existing-evidence-for-snapshot` when evidence already records the current content fingerprint.
Consider `--prior` instead of running again.

`verify check` recomputes the route from the evidence and rejects a forged one (`evidence.route-mismatch`,
`evidence.prior-mismatch`, `evidence.reused-result-mismatch`, `evidence.results-coverage`,
`evidence.results-sequence`, `evidence.execution-context`, `evidence.reuse-depth`, `evidence.reuse-cycle`).
Result `sequence` numbers count `run` entries only.

**Limits.** Recorded argv, extra arguments and tool versions are reported by the runner. They do not prove what
ran. Tool-level caching needs no forced rerun: a command marked `covered` or `reused` is not run, and for a command
that runs Kordrun counts its exit status even if the tool reported tasks as up to date.

### Device acceptance evidence

Version 2 evidence has a `device` section: a scope (`none`, `targeted`, `expanded`, `full`) with reason codes,
cases, reused cases and runs. `verify check` prints `device_status`:

- `not-applicable`: no `device` section, or scope `none` (when the project declares
  `device_acceptance.shared_paths`, a missing `device` section is checked like scope `none`, see below).
- `passed`: every selected case's last valid outcome is `passed`.
- `incomplete`: a case is `intermittent`, `precondition-unmet` or `not-run`, or has no valid result. `intermittent`
  never counts as passed.
- `failed`: a case's last valid outcome is `failed`.
- `blocked-environment`: a retry chain of environment failures reached the retry limit (default 2,
  `device_acceptance.environment_retry_limit`). A completed run that contains `invalid` results counts toward the
  retries too. Fix the device or emulator environment.

The `verify check` exit code is 0 only when the status is `current`, the verdict passes and `device_status` is
`not-applicable` or `passed`. `ci-readiness` treats `failed` and `blocked-environment` as blocked
(`device-failed`, `device-blocked-environment`), `incomplete` as pending (`device-incomplete`) and any other value
as blocked (`device-unknown-status`). A pending device acceptance therefore keeps readiness from `ready`.

When `device_acceptance.shared_paths` is declared, `device: null` is checked exactly like scope `none`: it is
refused with `device.expansion-required` when a baseline shows a shared-path change, and with
`device.expansion-unverifiable` when there is no baseline. So in such a project write a device section, at least
scope `none` with a reason. The optional `baseline_review: {reviewer, rationale}` lets a `none` or `targeted` scope
pass when no baseline exists. It never overrides an observed shared-path change.

Device rules a check can report include the following (the full list is in `tools/workflow/device-scope.mjs`):

- `device.expansion-required`: a `none` or `targeted` scope (or a missing `device` section where shared paths are
  declared) when the change since the prior, or since a reused case's source evidence, touches
  `device_acceptance.shared_paths`.
- `device.expansion-unverifiable`: the same scopes when shared paths are declared but there is no baseline (no
  `--prior` and no reused case from inspectable version 2 evidence). Remedy: choose a broader scope, pass
  `--prior`, or record a `baseline_review`.
- `device.targeted-needs-case`: a `targeted` scope needs at least one `reproduction` or `changed-behavior` case.
- `device.scope-needs-case`: an `expanded` or `full` scope with no case.
- `device.none-with-cases`: a `none` scope that lists cases, reused cases or runs.
- `device.reuse-needs-review`: a reused case whose source is not inspectable version 2 evidence needs a recorded
  reviewer and reason.
- `device.reuse-case-unknown`, `device.reuse-automatic-not-neutral`: the reused case has no passed last outcome in
  its source evidence, or an automatic reuse has affecting changes or a recorded delta that differs from the
  recomputation.
- `device.environment-issue-required`: an invalid or environment-failed run, or an `invalid` result, needs an
  issue name (`other` also needs a note). A case result carries `environment_issue` only with `invalid` or
  `precondition-unmet`.
- `device.retry-unknown`, `device.retry-limit-exceeded`: a bad `retry_of`, or retries beyond the limit.
- `device.run-fingerprint`: every run's fingerprint must equal the evidence's content fingerprint.

Limits: the retry budget is counted per `retry_of` chain, and `retry_of` is runner-reported, so a runner can start
a fresh chain. The shared paths are project configuration, not discovered.

### Progress, stalls and recovery

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" progress <task-dir> [--record] [--now <iso>]

Without `--record` this is a read-only live view. It takes no lock and writes nothing, so it is safe from another
shell while work is pending. `--record` appends `progress-state` records under the task lock, only when the state,
reason code or open wait changed. It also records stalls that happened while nobody looked, with their interval and
`detected_after_fact`. `--now` is for the live view only and is refused with `--record`. Exit codes: 0 for every
state except `probable-stall`, 1 for `probable-stall`, 2 invalid input, 3 precondition (`task-locked`, unknown task,
`config-changed-unresolved`). The JSON has `state`, `reason_code`, `reason`, `recovery_action`, `open_wait`,
`last_progress`, `collector`, `thresholds`, `measures` and `would_record`.

Kordrun never stops, signals or starts a process. A `probable-stall` is advice.

| State | Meaning | What to do |
| --- | --- | --- |
| `idle` | No pending work: no dispatch awaits its result, the current scope has its final outcome, and no CI or user wait opened after that outcome is open | Nothing |
| `active` | Recent progress, or inside a declared wait | Nothing |
| `quiet` | No observation for longer than the quiet threshold (default 10 min) | Nothing yet. Records appear at the next phase change or wait |
| `long-running` | Declared work past its expected time (`wait-past-expected`), or a CI wait past its threshold | Check the work is still running |
| `waiting-user` | A user wait is open | Answer, then record the wait end |
| `waiting-ci` | A CI wait is open | Check the CI run, then record the wait end |
| `usage-limit-pause` | A usage-limit wait is open until its reset plus grace | After the reset, run `runtime resume <task-dir>` |
| `probable-stall` | Nothing observed for the stall threshold (default 45 min) with no wait open; or a declared command, device or agent wait beyond the stall multiple (default 3) times its expected time and nothing observed for the stall threshold (`wait-exceeded`); or nothing observed after a usage-limit reset plus grace | Check whether the work is running. If you stop it yourself, continue with `runtime resume <task-dir>` |

A CI or user wait declared after the final outcome (for example while waiting for the PR checks) keeps `runtime progress` at `waiting-ci` (then `long-running` past the CI threshold) or `waiting-user` until its end record. Waits opened before the outcome, and waits of other kinds, do not.

Inside a user, CI or usage-limit wait the state is never `probable-stall`, except after a declared usage-limit
reset plus grace with nothing observed (`no-progress-after-usage-reset`). Observations are task records,
`progress` records and, when the collector store is readable and the task has bound sessions, collector events.
Collector events only count as activity. A missing or unreadable collector is reported (`unavailable`, `unbound`
or `available`) and never changes the state by itself. Hook times are receipt times. On Linux the collector is
expected to be `unavailable`.

Default thresholds are untested starting points. Version 2 projects can override them under `progress.thresholds`
and a command's `expected_minutes`.

**Recording waits.** Coordinators record `progress` events through `runtime record` only at phase changes and
when a wait starts or ends. A repeated record in the same phase without a wait is rejected. Wait kinds are
`command`, `device`, `agent`, `user`, `ci` and `usage-limit`. `ref` is a command ID or head SHA, never a session ID or
agent ID. `expected_minutes` is accepted only when a command or device wait starts. Each dispatch without a
result counts as an implicit agent wait. When several declared waits are open, the least alarming result wins, so
an open agent wait can mask an overdue command wait.

**Declaring a usage-limit pause, including after the fact.**

```json
{"type":"progress","phase":"verify","wait":{"kind":"usage-limit","action":"start","resets_at":"2026-12-08T22:00:00Z"}}
```

If you notice the pause only later, declare it with `"declared_after_fact": true` and `"started_at": "<ISO time>"`
on the `start` record. The next `progress --record` or `runtime resume` appends a new `progress-state` with
`supersedes` and the reason `reclassified-by-declaration`. The whole overlapping stall interval is reclassified,
even when the pause covers only part of it. Older records are never edited. Only usage-limit starts can be declared
after the fact.

**Stopping a process yourself.** Stop it in your own shell, then run `runtime resume <task-dir>`. Resume
re-resolves configuration. Only for tasks that already contain `progress` or `progress-state` records, it also
appends the recorded state. Other tasks and their resume output are unchanged. A held lock is reported as
`task-locked` and never fails the resume.

`status.md` shows the last recorded state, labelled "Recorded state, not live; run `runtime progress <task>`". The
audit report adds a "Progress measures" section built only from recorded states. `--record` and the resume
integration need a git repository for the task lock.

## Central audit storage (opt-in, steps 11-12)

For **read-only PR review** from a new session, use [Audit review](AUDIT_REVIEW.md).
The CLI and local MCP server use a project review credential. Review does not resume a task or upload work.

By default a project keeps its task audit in the repository. A project opts in by setting `"schema_version": 3` and
`"audit": { "storage": "central", "summary": true }` in its committed `kordrun.config.json`. Its tasks then keep every task
file in the local sync store under `<sync_dir>/projects/<project id>/` (not in the checkout) and upload it to the audit
service when one is configured. Setup, the central settings file, credentials and the service are in
[AUDIT_BACKEND.md](AUDIT_BACKEND.md). It is fixture-tested and real-PostgreSQL-tested locally, with no live Claude or
pilot acceptance.

Use `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` as usual. The skills read `audit.storage` from the start and
resume output, write task files under its absolute `audit.audit_dir` and scratch files under `audit.scratch_dir`, and never
create task files in the checkout. The legacy `start-task` CLI refuses an opted-in project.

- Runtime commands sync automatically (bounded, an `audit_sync` field or one stderr line) and never fail because the
  service is down. `runtime sync <task-dir>` or `runtime sync --all` uploads now.
- `runtime sync status` shows pending documents and requests, outbox batches, blocked files and rejections without
  contacting the service. `runtime sync verify <task-dir>` compares document hashes and observed request keys with the
  service (exit 1 when incomplete, or when anything is pending, rejected or blocked). Its `capture_coverage` note states
  that it does not prove Claude emitted, or the collector received, every event. Every file revision is journaled
  locally before upload, so revisions saved during an outage upload in order.
- `runtime report` writes into the store. `runtime summary <task-dir> [--write]` renders the one optional repository file,
  `<tasks.root>/<task-id>.md`; stage no other `<tasks.root>` path and make no audit-only commits.
- `kordrun status` prints an `audit sync:` line only when a central settings file or a store layout exists.
- `runtime sync --all --deadline-seconds N` bounds one run; sync results carry a `category`, and `runtime sync unlock`
  removes a lock whose owner cannot be verified. The scheduled monitor `kordrun sync-launcher`, the service restart
  drop-in and the recovery steps are in [AUDIT_BACKEND.md](AUDIT_BACKEND.md#safe-manual-recovery); they are
  fixture-tested only and not deployed.
- Files over 2 MiB are blocked, not uploaded. There is no search before step 14, and no resume of a task that is not in
  the local store before step 13 (`audit-task-not-local`).

## Audit and telemetry

Prompts, actual answers, plans, decisions, exact worker handoffs/results and verification stay under
the consuming repository's task directory (`docs/tasks/<id>/`, or `<tasks.root>/<id>/`); for a project that opted in to central audit storage they stay in the local sync store instead ([above](#central-audit-storage-opt-in-steps-11-12)). Use the installed recorder; its evidence hash checks remain intact, with additive numbered follow-up and `config-resolution` events. New task metadata records the installed plugin version/hash; a direct source invocation
has no installed-artifact proof. Source provenance does not prove which runtime model was selected.

Task and follow-up final reports are saved under outcomes/ and recorded with a hashed outcome event.
See [the outcome protocol](../plugin/docs/OUTCOMES.md) for corrections, historical gaps and the
separate final-commit/CI observations. This is coordinator-authored evidence, not transcript capture.

Global hooks write nothing for unbound sessions or for projects that still enable the legacy hooks. Binding opts one actual session
into Kordrun capture. Before binding, SessionStart and any early requests may be absent. Configured,
requested and observed profiles stay separate. When a task has profile evidence, the report adds a "Dispatch profiles" section comparing to-send, installed, hook-sent and observed values. Observations are attributed to a dispatch only when its runtime ID belongs to that dispatch alone. An original call and its resumes, or a call that Claude continued automatically (several activations under one runtime ID), show unknown per-dispatch observations, and their shared telemetry appears once under "Shared runtime telemetry". Reports retain missing/partial capture warnings.

Binding registers the project/session with an existing compatible local collector store when present.
It never installs, starts or changes the collector service or telemetry settings. Without that store,
lifecycle metadata is saved in the checkout but API-request token capture is unavailable. Collector
health alone is not proof of arriving events. No transcript or prompt body enters telemetry storage.

The plugin artifact is an explicit allowlist with LF-normalized source hashes. It excludes historical
audits, collector/service code, credentials and local state. npm archives remain private/unpublished.

## Implementation references

- [Shared protocol](../plugin/docs/WORKFLOW.md)
- [Audit schemas](../plugin/docs/AUDIT.md)
- [Claude personal plugin loading](https://code.claude.com/docs/en/plugins/create#make-a-plugin-load-in-every-session)
- [Plugin hooks and path variables](https://code.claude.com/docs/en/plugins/components)


Projects still enabling legacy agent-audit.mjs hooks keep their existing workflow until they remove them.
Kordrun refuses new task entry/binding there and suppresses its own hook capture, preventing duplicate events.
Dayflow's hooks are removed in its linked pull request. A task started by a legacy workflow and bound to a
session is captured by the Kordrun hook as the legacy hook recorded it. User-level discovery does not
automatically migrate a project.
