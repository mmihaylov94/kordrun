> Extraction note: this imported guide describes the existing Dayflow implementation. Agent definitions are inactive under `templates/dayflow/`. Generalized Kordrun setup is not implemented; see [README](../README.md) and [extraction notes](EXTRACTION.md).

# Agent execution and token audit

The audit answers which agents ran, their configured and observed models/effort, how long they took,
and how many tokens were observed. It collects no dollar or credit amounts.

The receiver, request identities and additive token rules below apply to Claude.
For Kordrun's opt-in [Codex usage snapshots](PROVIDERS.md#measure-codex-usage), read
`codex_usage` in the task report. The central audit stores these as evidence documents.
The request table, activity request totals and CSV exclude these observations.

## What is captured

Repository hooks automatically record session/agent lifecycle and Agent-result metadata in ignored
`.dayflow/agent-audit/`. A local receiver adds per-request token measurements; reports sum the observed requests. The receiver is
either the [background collector](#background-collector-windows) (Windows) or the
[manual receiver](#manual-receiver-alternative). Nothing is
sent to an external analytics service by these helpers. Only allowlisted metadata is saved; prompts,
responses, tool arguments, transcript contents, account identity and financial fields are discarded.

| Measurement | Source and meaning |
| --- | --- |
| Agent identity and role | Claude session/agent IDs and lifecycle hooks |
| Configured model/effort | Agent definition, distinct from an explicit invocation override |
| Observed model | Agent result and API request events; model changes remain visible |
| Observed effort | API request effort; SubagentStop records the setting at stop time separately |
| Duration | Hook intervals and reported run duration; API time is a separate measurement |
| Tokens | Input, output, cache-read and cache-write from each observed API request |
| Capture coverage | Missing fields, unknown attribution, missing stops and uncertain duplicates |

Claude's Agent result `usage` and `totalTokens` describe the **final request**, not the whole agent run.
The audit never treats those values as cumulative usage. Tokens are observed request totals, not a
claim that every possible request was captured. A missing measurement is unavailable, not zero.
Totals include input, output, cache-read and cache-write tokens. A grand total is only reported when
all four fields are present for every observed request; otherwise known fields remain partial subtotals.
The report's `stopped` state means a stop/result was observed. It does not mean the task passed review,
acceptance checks, or complete telemetry capture.

## Background collector (Windows)

The collector is a hidden per-user receiver: a scheduled task runs a supervisor that restarts the
receiver process. One install covers every registered repository and worktree, and no terminal has to
stay open. It is implemented; real-account behavior is listed under "Open checks" below.

### Set up

From a Dayflow checkout with Node.js 22+:

~~~text
node tools/workflow/collector.mjs install
node tools/workflow/collector.mjs register <repository-path>
node tools/workflow/collector.mjs telemetry setup
node tools/workflow/collector.mjs status
~~~

Then fully close and restart Claude and every VS Code window; telemetry settings are read only at
startup. `register` defaults to the current directory; repeat it per repository. `install` supports
Windows only; elsewhere run `collector.mjs run` in the foreground or under your own service manager.

| Command | Effect |
| --- | --- |
| `install [--port 4320] [--task-name N] [--install-dir D] [--data-dir D] [--settings F]` | Copies the collector to the install directory, creates a per-user scheduled task, starts it and waits for health. Rerun after updating the checkout; an unchanged install only re-enables and starts the task. |
| `start` / `stop` | `start` enables and runs the task. `stop` disables the task and stops the process until `start`. |
| `status [--json]` | Install, version, Node, task, health, counters, registered repositories and worktrees, telemetry state. Exit 0 healthy, 2 not installed, 3 stopped or unhealthy, 1 error, 4 unsupported data layout. |
| `register [path]`, `unregister [path]`, `projects [--json]` | Manage repositories by git common directory, so all worktrees are covered. |
| `telemetry setup [--port] [--settings]`, `telemetry revert [--settings]`, `telemetry status` | Write, remove or inspect the user-level Claude telemetry keys. |
| `uninstall [--delete-data --yes]` | Removes the task and install directory and reverts unchanged telemetry keys. Collected data is kept unless `--delete-data --yes` is given. |
| `run [--config install.json] [--data-dir D] [--port P]` | Portable foreground supervisor (what the task runs). |

### Locations

| What | Windows default |
| --- | --- |
| Install (collector copy, `install.json`) | `%LOCALAPPDATA%\Dayflow\collector` |
| Data (`layout.json`, `sessions\`, `projects\`, `collector\` lock/token/log/setup record) | `%LOCALAPPDATA%\Dayflow\agent-audit` |
| Claude settings changed by `telemetry setup` | `~/.claude/settings.json` (user level) |
| Scheduled task | `Dayflow\TokenCollector` is tried first, then root-level `DayflowTokenCollector`; `status` shows the actual name |

The default port is 4320, chosen to coexist with the manual receiver on 4319; the receiver listens on
127.0.0.1 only. Overrides are `--port`, `--install-dir`, `--data-dir`, `--settings` and the
`DAYFLOW_COLLECTOR_HOME` / `DAYFLOW_AUDIT_HOME` variables.

Hooks and exports find the data directory from `DAYFLOW_AUDIT_HOME` (if an absolute path), else the
default. `install` therefore refuses a `--data-dir` that differs from that directory, and `status`
notes a mismatch. For a non-default data directory, set a **user-level** (persistent) `DAYFLOW_AUDIT_HOME`
to it before starting Claude and VS Code; an install-shell-only variable is not enough.

### What is collected, retained and discarded

The collector stores the same allowlisted metadata as the hooks; prompts, responses, tool arguments,
account identity, e-mail and cost fields are discarded.

| Session | Handling |
| --- | --- |
| In a registered repository whose checked-in `.claude/settings.json` runs the Dayflow audit hooks | Attributed and retained. |
| Anything else (other projects, unregistered repositories, worktrees without collector-aware hook code) | Unknown: kept at most 24 hours and capped at 20,000 events or 50 MB (oldest deleted first); only counts are reported. |

Only projects with checked-in Dayflow hooks are attributed; no user-level hook is installed. Telemetry
requests carry no project path, so attribution comes from the hook event. A worktree whose checkout
lacks the collector-aware hook code (`tools/workflow/audit-store.mjs` with its layout marker) cannot
be routed: its sessions stay unknown and are deleted. `register` and `status` list each worktree as
`routing` or `no routing` and warn about the latter. The legacy per-checkout store
`.dayflow/agent-audit` is still read and not migrated; reports deduplicate across stores by event ID
and request/client ID. `bind` with an unreadable user store binds in the checkout and warns; the
session is registered when capture can read the store.

### Kordrun names, legacy names and stores (step 5 closeout)

This guide describes the Dayflow-era implementation. The shared code now reads Kordrun names first and the old names second; nothing is renamed, copied or moved on disk.

- Variables: `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME`, `KORDRUN_CLAUDE_EXECUTABLE` before `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME`, `DAYFLOW_CLAUDE_BIN`. Two names with different values are an error naming the variables, not their values; equal paths (compared lexically) use the Kordrun name. Tests use `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1`.
- Stores: the per-checkout store is `.dayflow/agent-audit` while it exists, else `.kordrun/agent-audit`; both is refused. The user store is the legacy `%LOCALAPPDATA%\Dayflow\agent-audit` (or `$XDG_DATA_HOME/dayflow/agent-audit`) while it exists, else `Kordrun`; both is refused. A resolved directory that differs from an existing legacy store (through `KORDRUN_AUDIT_HOME` or the machine-local file) is refused, so capture never splits. A coded failure stops the hook and writes nothing.
- Collector: `install` refuses when the data directory differs from the one the hooks resolve, on a store error, or when a legacy-named scheduled task (`Dayflow\TokenCollector`, `DayflowTokenCollector`) exists; its messages name sources, not values taken from the environment or the machine file. Health accepts the `kordrun-agent-audit` and the legacy `dayflow-agent-audit` identity; the default task names are `Kordrun\TokenCollector` and `KordrunTokenCollector`. This change does not install, upgrade or replace a running service. The packaged `kordrun` command later installs and updates a managed collector (see "Packaged collector update and restore"); it still refuses to replace a legacy-named task.
- Machine-local file: [contract section 5](WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer). A broken file at its default location stops hook capture even when `KORDRUN_AUDIT_HOME` is set (intended; always reported).
- Retention: the plugin hook registers only sessions bound to a task, including a bound task of the legacy workflow. A Dayflow session that was never bound (an ordinary chat) is unknown after Dayflow's hook migration and is deleted within 24 hours with its token data, as in every other project. Existing history is unaffected. `collector.mjs register` still warns that Dayflow does not run the Dayflow audit hook because the collector is unchanged.
- Known limit: `report` refuses an existing user-store folder that has no `layout.json` (pre-existing behavior, unchanged).

### Telemetry settings and the opt-out

`telemetry setup` merges `CLAUDE_CODE_ENABLE_TELEMETRY` and the `OTEL_*` exporter keys into the `env`
block of the user settings and leaves other settings unchanged. It refuses, naming keys but never
values, when different telemetry values, an `otelHeadersHelper` or a managed telemetry configuration
conflict. It also refuses when the settings folder does not exist (start Claude once or pass
`--settings`), or when a setup record names another settings file (run `telemetry revert --settings
<that path>` first). It warns when `CLAUDE_CONFIG_DIR` is set: setup edits the given or default path,
and whether Claude then reads it is not verified.

Settings `env` values win over the same process variables, so setup **overrides the manual 4319
`serve`/`env`/`run` method** and applies to all Claude CLI and VS Code sessions of the account.
Sessions outside registered, hooked repositories are deleted as unknown within 24 hours. To exclude a
repository, set `OTEL_LOGS_EXPORTER=none` in its local settings and restart Claude. Opt-out and
capture resumption were verified on the owner's Windows setup on 2026-12-04; see the acceptance record below.

No byte backup of `settings.json` is made. Setup keeps a record of the keys it added and the values it
wrote. During an update the record is written first and also keeps the values being replaced, so a
failed or interrupted setup can be rerun or reverted safely; rerunning setup completes it.
`telemetry revert` and `uninstall` remove only keys that still hold a value setup wrote and report
changed keys by name. While an update is pending, `telemetry status` and `status --json` report
`record_pending` with a warning, and plain `status` prints the same warning on a `Warning:` line
after the `Telemetry:` line. Managed settings
are checked only at a known path, so `status` may show `effective=unknown`.

### Packaged collector update and restore

`kordrun init|update|rollback` (see [USER_WORKFLOWS.md](USER_WORKFLOWS.md#packaged-command-line)) install and
switch the managed collector from the release tarball (Windows). The installer first checks the source files against
the release manifest (`content-changed`), stages and verifies `app.new`, disables the managed task, stops the
running instance and verifies the stop, writes `install.previous.json`, renames `app` to `app.old` and `app.new`
to `app`, replaces `install.json`, recreates and starts the task, and waits for health. Only then does it remove the
marker and `app.old`. Every step after the verified stop, including a thrown error, is inside the restore path: a
failed step or an unhealthy start restores the previous copy and task: exit 5 (restored and healthy). If the
restore fails the marker is kept and the CLI exits 6 (restore failed); `kordrun recover` retries. When `init`
installed the plugin but the collector part failed, it exits 4 with outcome `installed` (run `kordrun init`
again); it exits 1 only when nothing changed. A first `init` whose collector install throws has no previous
collector to restore: it exits 6 with outcome `restore-failed`, collector state `install-failed` and
`kordrun recover` in `next`. If `install.previous.json` is a folder or a link (`marker-not-file`), `init`, `update`,
`rollback`, `recover` and `check` refuse with exit 1 and nothing changes (`remove` and the other changing commands
only when they first recover a pending record); `status` warns, `doctor` counts it as a problem, and `next`
gives the manual step. A crash mid-switch is reconciled by `kordrun recover` from the
marker. Restores wait up to 30 seconds. Data and registrations are never touched, and `kordrun remove` keeps the
data directory. An install directory inside the Kordrun home is allowed (the default layout). It is refused
(`collector-location-overlap`) when it equals or contains the home or the home's `installation.json`,
`kordrun.lock` or `releases/`, lies inside `releases/`, or overlaps the data directory or the Claude directory in either direction.
`collector.mjs uninstall` refuses an install directory that holds such files.

Ownership of the install directory: `check` and a first `init` refuse an install directory that exists, is not
managed by this installation and is not empty (`collector-dir-not-empty`, exit 1, nothing changed);
`collector-unmanaged` still applies when it holds `install.json` or an `app` folder (a file or link named `app`
is refused as `collector-dir-not-empty`), and an interrupted setup of this
installation stays recoverable. `kordrun remove` and `collector.mjs uninstall` delete only Kordrun-owned entries:
`app`, `app.new`, `app.old` and `app.failed` (only the collector's own files inside them), `install.json`,
`install.previous.json` and Kordrun's temporary files. The install directory itself is removed only if it is empty
afterward; unrelated entries are kept. A linked install directory (symbolic link or junction) is never removed: its
owned entries go and the link stays. The warning `collector-dir-kept` is shown whenever the directory is left in
place (unrelated entries remain, or it cannot be removed because it is a link or still in use), and the collector is
still reported removed. Known limit: files placed by hand inside the collector's own `app*` folders are not
protected during an update or recovery.

A plugin-only installation (`--no-collector`) has no collector data directory, so `check`, `init`, `update`,
`rollback` and `doctor` check the audit store that the plugin runtime uses (`--data-dir` for `check` and `init`,
otherwise `KORDRUN_AUDIT_HOME`, then `DAYFLOW_AUDIT_HOME`, the machine-local file or the default) and refuse an
unsupported layout (`incompatible-audit-layout`) or an unresolvable store (`audit-store-unresolved`) with exit 1.
With a pending record, such a store problem also blocks `recover` and `remove` (exit 1, nothing changed) until it
is fixed: an incompatible layout needs a CLI release that supports that layout, and a resolution error needs the
environment variables or the machine-local file corrected. `--data-dir` on `check` or `init --no-collector` checks
that store, but later commands and the plugin runtime resolve the store from the environment, so pass the same
store both ways.

At supervisor start the files in `app/` are hashed and compared with the version in `install.json`. A difference
or a missing file makes it refuse to start and log `version-mismatch`; `kordrun status` and `doctor` report
`content-changed`. A reinstall is needed; the code confirms only `kordrun remove` followed by `kordrun init`, not a
shorter path.

Limits: the switch stops the collector, so events sent during the stop and restart window may be lost; a
legacy-named task (`Dayflow\TokenCollector`, `DayflowTokenCollector`) is refused, not replaced; Linux has no managed
service (step 9); an update on a real account (the owner's live collector) has not been run (an isolated running
service was updated live, roadmap step 7 checklist row 14).

### Limits

The [step 2 follow-up register](WORKFLOW_PLATFORM_ROADMAP.md#step-2-follow-up-acceptance) assigns
remaining startup, settings-location, standard-user and version-identity acceptance to packaging/support work.

- Fully restart Claude and VS Code after setup; settings are read only at startup.
- Collector version identity (F-05): a collector built by step 7 or later is `1.1.0+<hash12>`, a hash over the
  app files in a fixed order of their canonical text (valid UTF-8 with a leading BOM removed and CRLF as LF).
  Line endings and a BOM do not change it, an edited file does, a missing file is refused
  (`collector-files-missing`), and a file that is not valid UTF-8 hashes by its raw bytes, so a corrupt copy never
  matches a valid one. `release_hash` of the release tarball covers this version.
  `status` (and so `kordrun status` and `rollback`) recomputes the identity of the installed `app/` files with the
  current algorithm. An install recorded with a different algorithm (a `1.0.0+` version) gets `app_changed: null`
  and a note that it predates F-05 and was not checked, instead of a false version mismatch. F-05 is delivered
  with fixture tests; the live check is tracked in the roadmap step 7 checklist.
- Setup edits the selected settings file. Actual capture with a custom `CLAUDE_CONFIG_DIR` remains
  unverified; use `--settings` where appropriate and verify capture after restarting Claude.
- Running does not mean events are arriving. `status` counters (`received_batches`, `stored_events`)
  are in-memory since the worker started, not persisted. Unknown-session counts refresh at startup and
  every 60 s sweep and may lag. Export a report after a real request to confirm capture.
- Events sent while the collector is down may be lost; exporter retry behavior is not documented.
- After a whole-process kill the scheduler relaunches at its next 5-minute trigger, so up to about
  5 minutes of events may be lost. A worker crash alone is restarted by the supervisor with backoff.
- Known gaps: a transient file-system error while the supervisor publishes its lock at startup can
  make it exit, and rare simultaneous starts are resolved by the next trigger. After a failed tombstone
  restore a session can look unregistered for up to one sweep (60 s).
- A different process on the port prevents a healthy install; reinstall with `--port <free port>`.
- `stop` leaves telemetry configured; Claude then exports to a closed port until `start` or
  `telemetry revert`.

### Central audit upload (steps 11-12)

The collector, its stores and the machine-local file `machine.json` are unchanged by the central audit backend. For
an opted-in Claude task the runtime reads (never writes) the user collector store's events for the task's bound sessions, plus
hook events it captured itself under the sync store's `capture/` folder when no collector store knows the project, and
uploads them as request rows with the task's documents. Absent token fields stay unknown. Paths and transcript locations
are dropped from the stored raw fields. The collector service is not installed or changed, and uploads are not a
collector function. See [AUDIT_BACKEND.md](AUDIT_BACKEND.md).

### Manual validation and remaining coverage

Verified on the owner's Windows setup on 2026-12-04: installation and telemetry setup, normal VS Code
capture, startup after reboot/sign-in, retained measurements, sleep/wake, per-project opt-out and capture
resumption. See the [acceptance record](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-04-background-token-collector/verification.md#manual-acceptance-2026-12-04)
for user-reported and directly inspected evidence.

- Battery testing is not applicable on the owner's laptop, which has no battery; behavior on battery is unverified.
- A standard (non-administrator) account remains unverified; earlier tests used a non-elevated administrator-group account.
- No separate real-account console-visibility observation was reported; the isolated no-window test passed.

## Manual receiver (alternative)

Use this where the collector is not installed (non-Windows or a one-off session). Do not combine it
with `telemetry setup`: after setup, user settings override these process variables.

The helpers require Node.js 22+ and use its built-in modules; no package installation is needed.
Lifecycle hooks work without a receiver. Per-request token capture needs telemetry enabled **before Claude
starts**. Claude ignores exporter settings in project/local settings, so this repository does not put
them there or silently change your user settings.

For terminal work, wrap the normal launcher:

~~~text
node tools/workflow/agent-audit.mjs run -- node tools/workflow/start-task.mjs category-picker --prompt-file .dayflow/task.md
~~~

This starts a receiver on an available loopback port, passes its settings to the child, waits briefly
for buffered events when the child exits, and stops the receiver. It also works with a native
`claude` executable (`claude.exe` on Windows) for an interactive/resumed session.
The wrapper does not run through a shell; Windows `.cmd`/`.bat` launchers need a separate native
executable or the extension setup below.

For the **VS Code extension on Windows**, finish active work and close all VS Code windows first.
From the chosen repository/worktree, keep this running in one terminal:

~~~text
node tools/workflow/agent-audit.mjs serve --port 4319
~~~

In another PowerShell terminal in the same checkout:

~~~powershell
$dayflowAuditEnv = node tools/workflow/agent-audit.mjs env --port 4319 | ConvertFrom-Json
$dayflowAuditEnv.PSObject.Properties | ForEach-Object {
    [Environment]::SetEnvironmentVariable($_.Name, [string]$_.Value, 'Process')
}
code --new-window .
~~~

Start a fresh Claude conversation in that window. An already-running VS Code process can retain its
old environment even when another window opens; close it fully before launching this way.
These settings apply to the current terminal and processes launched from it; they do not persist in
user/global settings. Keep the receiver open throughout the session and allow buffered events to arrive
before stopping it.
For Linux, the same native-process wrapper can launch `code --new-window --wait .` after closing
existing VS Code processes. Alternatively use `env` output to configure the launching shell.
Do not start a second receiver on the same port (including the collector's). Different concurrent worktrees need distinct receivers
and ports, with each editor launched from its matching checkout.

Managed settings can override exporters. Hooks or telemetry can also be disabled by the runtime.
Do not assume capture succeeded because configuration exists: after the first real agent completes,
export its report and verify that request counts and observed model/effort are present. Missing tokens
mean capture needs checking; they do not mean the agent used no tokens.

## Associate a session with a task

The feature and bug skills bind their actual `${CLAUDE_SESSION_ID}` to the task before delegation:

~~~text
node tools/workflow/agent-audit.mjs bind docs/tasks/YYYY-MM-DD-task --session ACTUAL_SESSION_ID
~~~

The binding is immutable and checks the task's branch. A resumed task in a new session gets another
binding to the same task. Never copy a reserved/generated ID or guess the session from the current
branch. A session already assigned to another task requires a fresh conversation.
Unbound events remain local and are not silently assigned to a task.

## Export and analyze

~~~text
node tools/workflow/audit-report.mjs docs/tasks/YYYY-MM-DD-task
node tools/workflow/audit-report.mjs --all
node tools/workflow/audit-report.mjs --saved
~~~

A task export creates `metrics/agents.json`, `metrics/agents.csv` and `metrics/summary.md` beneath its
audit directory. Review and commit these sanitized snapshots with the task. JSON retains detail;
CSV is suitable for a spreadsheet or grouped comparisons; Markdown gives a quick readable summary.

Re-export preserves earlier sessions that have no local observations, with their original source IDs
and cutoffs. With no local observations at all, an existing task snapshot stays unchanged. Refreshing
the same session requires all previously recorded source event IDs to be available locally; missing
history or legacy provenance causes a refusal before files are overwritten. Export from the original
capture in that case; do not delete the saved snapshot to bypass the check. New sessions can be added
without reconstructing absent earlier raw events. JSON records session provenance; rows retain their
source report ID and cutoff.

`--all` compares raw observations from locally captured, explicitly bound sessions. `--saved` reads
saved per-task snapshots in the current checkout, including committed snapshots pulled from the Linux VM
when this machine has no raw capture. It also reads uncommitted snapshot edits, so review their diff.
Neither comparison command changes the per-task snapshots. Results go under ignored
`.dayflow/agent-audit/reports/`: `--all` writes `agents.json`, `agents.csv` and `summary.md`;
`--saved` writes `saved-agents.json`, `saved-agents.csv` and `saved-summary.md`.
Raw local observations and saved snapshots are not silently mixed in comparison reports.

Saved snapshots keep the attribution they were exported with; the coordinator-attribution fix did not
refresh historical snapshots. A per-task re-export recomputes attribution for sessions with local
observations and includes their later local requests, so totals can change for other reasons too
(subject to the refusal rules above). Sessions retained without local observations keep their old scope, so a refreshed snapshot can mix
pre-fix and post-fix rows. Snapshots exported with older code elsewhere (for example on the Linux VM)
also keep their scopes. A saved `unattributed | sdk` row comes only from a pre-fix export. Do not
aggregate a pre-fix and a post-fix snapshot of the same task: the same requests would count twice
(`--saved` reads one snapshot per task).

The same actions are available with `/dayflow-audit <task-dir>`, `/dayflow-audit --all` and
`/dayflow-audit --saved`. Analysis should compare similar tasks/roles and review outcomes alongside
tokens; fewer tokens alone do not establish a better workflow. It does not automatically change models.

Every report records its generation time, source cutoff and coverage. All reports remain marked
provisional because late, dropped or disabled telemetry cannot be ruled out. During a live session,
later requests—including delivery/documentation work—can arrive after export. Once Claude and buffered
telemetry delivery finish, export again for the last observed snapshot; this still cannot certify
lossless capture. Keep matching report IDs together when comparing JSON, CSV and Markdown.
Avoid an endless commit loop: later closure observations can live in the PR/report.

Do not add parallel agent durations together and call that task wall time. Resumed agents retain their
identity and activation history; idle gaps, active intervals and request durations have different meanings.
An `agent_id` attributes a request to that agent, and `query_source` `compact` is compaction. A
request is coordinator usage only if its session is explicitly bound to the task, it has no
`agent_id`, and its `query_source` is one of these main-thread labels:

| Label | Meaning | Evidence |
| --- | --- | --- |
| `sdk` | Main thread in SDK/headless mode (VS Code extension, `claude -p`, SDK apps) | VS Code: observed in captured sessions; `claude -p`/SDK apps: Claude Code source only |
| `repl_main_thread` | Main thread in the terminal | Claude Code source and existing tests; not observed in captured data |
| `repl_main_thread:<variant>` | Terminal output-style variants | Claude Code source only; not observed |

Every other or missing label (for example `generate_session_title`, `prompt_suggestion`, `hook_agent`
without an `agent_id`, or an unknown one) stays unattributed under its own label. Model, timing, cwd
or a missing `agent_id` alone never attribute a request. Coordinator rows are one per session and
source label. The official docs give only example `query_source` values (such as
`repl_main_thread` and `compact`); `sdk`, the output-style variants and the side labels are
undocumented internals. They were checked against Claude Code 2.1.334 (CLI) and 2.1.336 (VS Code
bundled binary) on 2026-12-04; unknown or future labels stay unattributed.

**Central Claude activity.** The [task dashboard](DASHBOARD.md#claude-usage) reads only
stored requests. Normal sync selects explicitly bound Claude sessions, filters out Codex
and sends `dispatch_key: null`. A request can have an agent ID without an agent type.
The session binding file stays local. Ingestion creates a project session from the upload
and keeps its first task association. Coordinator attribution therefore requires a matching
session row, task, project and raw session ID plus a main-thread source and no worker evidence.
This trusts the bound-only uploader. PostgreSQL cannot independently authenticate a local
binding in a forged upload. A missing or contradictory association cannot establish coordinator use.

An agent ID, matching dispatch link or Kordrun agent type can establish worker scope.
Only recognized built-in roles appear by name. Conflicting evidence or an unrecognized role
leaves the worker’s role unknown.
The projection checks task dispatch and result records because the runtime ID may first
appear on a result. Consistent resumes can establish one role but cannot partition costs
between activations. A worker with ambiguous role evidence stays in the worker total.
Ingestion deduplicates by project and source key. The report counts each stored row once
and never deduplicates by guessed identity or timing. Unseen requests remain unmeasurable.

Unidentified stop-only agent observations are shown separately in Markdown. The derived
observation_kind is unidentified_lifecycle only for a stopped agent row with no role, start,
completed-call evidence or captured API requests. JSON/CSV preserve the original scope, rows and
measurements and add the derived classification; summary.unidentified_lifecycle_rows is additive.
Older saved rows are classified from their evidence when read, without rewriting their source files.
agent_rows still counts raw agent observations, not dispatched workers. Unknown tokens/time remain
unavailable. Failed observations without stop evidence, identified unmeasured workers and agents with
requests remain in the main table. Source labels distinguish auxiliary requests. Do not infer identity
from timing, model or nearby requests.

Only documented request IDs (or client IDs) are deduplicated; requests with neither remain separate
observations with duplicate uncertainty.

Existing historical runs cannot be reconstructed from their prose audits. This implementation was
tested with synthetic payloads, temporary repositories and a real local receiver, not an actual
Claude model call. The background collector was additionally tested with synthetic payloads in
temporary stores, real isolated scheduled tasks (`DayflowTest-*`, non-elevated Windows) and one real
Claude CLI request exported to a temporary collector; the real-account install, sign-in, reboot and
VS Code behavior remain the open checks above. No measurements are invented for earlier Codex-assisted work.

## Reuse and parallel execution

The [execution protocol](WORKFLOW_EXECUTION.md) adds coordinator-recorded `agents/execution.md` entries
and exact prompt/result files for every initial assignment and resumed message. This records the
logical worker, actual known runtime handle, phase/group, dependencies, ownership, snapshot, requested
profile and result, including replacement reasons. The ledger is not automatically imported into
metrics and is not proof of runtime usage.

Current Claude can resume a worker through `SendMessage` without a new `Agent` call. The existing
Agent/Task result hook does not capture those message bodies or dispatches; the coordinator records
them in the textual audit. Lifecycle/request events still contribute when emitted. Lifecycle counts
are observed `SubagentStart` events, not a guaranteed count of assignments/resumes. Missing start/stop
pairs remain incomplete, and messages never supply invented durations or tokens. Resumed context and
prompt cache reuse are different things; report new input, cache-read/cache-write and output separately.

Use the dispatch ledger to distinguish workers from assignments and planned overlap from actual
execution. Compare elapsed timestamps and review/rework outcomes alongside measured tokens. Do not
sum worker durations into task wall time, infer shared cache between separate agents, or claim savings
without a comparable live run. Full task history remains stored even when only a compact delta is sent.

## Maintenance

~~~text
node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/collector.test.mjs
node tools/workflow/validate.mjs
~~~

Real scheduled-task and real-Claude collector checks are in `tools/workflow/collector-lifecycle.test.mjs`.
They are opt-in (`DAYFLOW_REAL_LIFECYCLE=1`, Windows only; `DAYFLOW_REAL_LIFECYCLE_SLOW=1` and
`DAYFLOW_REAL_CLAUDE=1` extend them) and never run in CI. Their outcomes are recorded in the task's
verification.md.

Sources checked 2026-12-03: [hook fields](https://code.claude.com/docs/en/hooks#common-input-fields),
[Agent result semantics](https://code.claude.com/docs/en/hooks#agent),
[request telemetry](https://code.claude.com/docs/en/monitoring-usage#api-request-event) and
[skill session substitution](https://code.claude.com/docs/en/skills).

For task closure, use the cutoff and post-session export rules in [WORKFLOW_EXECUTION.md](WORKFLOW_EXECUTION.md#close-the-task-without-rebuilding-its-history). A final in-session snapshot still excludes later requests and buffered events; label its boundaries rather than presenting it as complete task usage.
