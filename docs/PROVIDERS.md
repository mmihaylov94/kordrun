# Choose a workflow provider

Codex and [Claude](USER_WORKFLOWS.md) use the same [workflow](../plugin/docs/WORKFLOW.md),
project configuration, audit records, verification rules and delivery gates. Choose a provider by
invoking its entry point. Ordinary chats stay outside Kordrun. Claude's existing `/kordrun:task`,
`/kordrun:bug` and `/kordrun:follow-up` commands keep their installation and task history.

## Manage providers together

Use [offline client management](RELEASE.md#manage-an-offline-client) to install
the CLI and select providers, then upgrade or roll them back together. For example,
after a trusted bootstrap and with the variables in that guide, run in Windows CMD

```bat
kordrun client apply --providers codex --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
kordrun client doctor --json
```

Use `both` for Codex and Claude. Later applies use the installed selection.
For an older matching Codex snapshot, confirm its packaged origin before using
`--confirm-codex`. Keep source setup independent. To move from source, remove the
source skills explicitly before packaged setup. Restart clients after switching.
The commands below manage Codex independently and leave the CLI unchanged.

## Set up Codex with the packaged client

After [verifying the bundle and installing the client](RELEASE.md), run these commands
from any directory in Windows CMD.

```bat
kordrun codex setup
kordrun codex status --json
kordrun codex doctor --json
```

Setup rebuilds the runtime from the verified package and checks its version, source hash
and install record against the embedded plugin before switching skills. All three skills
point at the private Codex snapshot. They do not load a checkout or require Claude.
Use `kordrun codex remove` to remove those skills independently of the Claude plugin.
The client requirements, locations and explicit invocation rules below apply to either
setup method. Usage capture stays off unless explicitly requested.

## Set up Codex from source

Use Node.js 22 or later, Git, and an authenticated Codex client with explicit
[skills](https://developers.openai.com/codex/skills/) and
[subagents](https://developers.openai.com/codex/subagents/). GitHub delivery also needs
authenticated `gh`. From the Kordrun checkout root in Windows Command Prompt, run

```bat
node bin\kordrun.mjs codex setup
node bin\kordrun.mjs codex status --json
node bin\kordrun.mjs codex doctor --json
```

Setup writes three explicit-only skills under `%USERPROFILE%\.codex\skills` and a verified
runtime snapshot under `%USERPROFILE%\.codex\kordrun`. An absolute `CODEX_HOME` replaces
the default `%USERPROFILE%\.codex`. For isolated tests `--home <absolute-user-home>`
selects that home's `.codex` directory even if the environment sets another location.
Use the same home for all lifecycle commands. Setup needs no Claude executable,
plugin registration, settings change, global package install or collector service. The runtime
shares the project's existing registration and audit destination. Do not register a second
project for another provider. Use the existing [central audit setup](AUDIT_BACKEND.md) for a
project that opts into central storage.

Doctor checks the installed files. Client discovery and subagent availability remain unknown
until tested in that client. Open a fresh Codex thread in the target checkout, type `$` and
select the named skill. Restart the client if the skills are missing. Check for disabled skills
or agent restrictions if discovery still fails. Record the client surface and version when testing.

On Windows, the bootstrap used native Codex subagents directly. In an isolated test with
CLI 0.178.0-alpha.5, [skills/list](https://developers.openai.com/codex/app-server/)
found all three enabled user skills under `CODEX_HOME/skills`. It found none in the
isolated `.agents/skills` location. The CLI's `debug prompt-input` alone did not establish
skill loading. The examples below are intended interactive inputs. An interactive
end-to-end run starting from the installed skills remains an acceptance check.

## Invoke one workflow

Send each example as **one message**. Use a fresh thread for a new task or bug. The default
route is lightweight, with recorded escalation when needed. Use `--full` for full planning.

```text
$kordrun-task --full
Add a worked example to the installation guide.
Check the commands against the CLI help and open a draft PR.
```

```text
$kordrun-bug
Investigate why a missing input file produces an empty error message.
Reproduce the problem and add a regression test before fixing it.
```

For a bounded correction, use the original thread and replace the example path with the
returned `taskPath`. Keep the recorded branch checked out.

```text
$kordrun-follow-up docs/tasks/2026-12-18-install-example
Add the rollback command to the example.
Recheck the guide and update the same draft PR.
```

To resume unfinished work, send the original task or bug skill with just its task path. A new
thread reconstructs context from saved evidence. The coordinator records replacement workers
under their existing logical roles. Each new follow-up gets the next number under the same audit
ID. An interrupted round continues under its existing number.

## Update, roll back or remove

For a packaged installation, substitute `kordrun` for `node bin\kordrun.mjs` below.
Before updating, install the desired verified client tarball. For source installations,
check out the desired revision and run the commands from the Kordrun root.
Rollback restores the retained previous installation after an update or removal.
Removal deactivates the three skills and retains inactive files for recovery. Use `recover`
after an interrupted operation. Preserve any local modifications if an ownership check fails.
For `kordrun-locked`, check [lock diagnostics](RELEASE.md#diagnose-a-lock-refusal).
Standalone Codex changes and coordinated upgrades share the Codex installation
lock. When both locks apply, Kordrun acquires the management home lock before
the Codex lock.

```bat
node bin\kordrun.mjs codex update
node bin\kordrun.mjs codex rollback
node bin\kordrun.mjs codex remove
node bin\kordrun.mjs codex recover
```

## Capabilities and evidence

The [Codex adapter](../plugin/docs/CODEX.md) selects `--provider codex` for start, resume
and bind. Legacy workflows retain Claude defaults. A provider mismatch stops the workflow.
The adapter records the bound thread as `codex.<thread-id>` and qualifies worker IDs with
that session. It uses the role instructions and eligible project specialists from the shared
protocol. Check the actual client's permissions and agent defaults before delegation.
Read-only review is a separate assignment under the parent's sandbox.

The Codex client must supply `CODEX_THREAD_ID` to runtime processes. Without it, use
read-only inspection and report the limitation. An explicit bind by a fresh thread
retires the previous coordinator. Bind before resuming changed configuration, then
cancel or fail old interrupted calls and dispatch replacements with new identities.
Never set the variable to an ID taken from an earlier session.

Independent review covers the files present at dispatch and completion. Coordinator
edits after approval require re-review of the changed content before readiness. An
audit-only commit can retain approval. The runtime checks the local head, clean
non-audit files and applicable verification evidence at readiness. See the
[delivery instructions](../plugin/docs/CODEX.md#review-the-delivered-content).

Only for initial bootstrap from a pre-provider runtime, `bind --provider codex --adopt-codex`
can attach an unassigned task before its first worker dispatch, delivery or follow-up.
It refuses an existing provider or other session binding. Preserve any earlier manual steps
as separate evidence and keep the original task metadata unchanged.

Codex requests full inherited context for the independent reviewer. Explicit non-reviewer
efforts of `low`, `medium`, `high` and `xhigh` require a fresh worker context and complete brief.
Explicit pinned models, per-worker turn caps, reviewer effort overrides and incompatible
specialist requirements block dispatch. Project settings remain explicit even when they match
Claude defaults. Profiles describe requests. Missing model observations, usage and cache data
remain unknown. Codex sessions stay outside Claude's collector.

## Measure Codex usage

Capture is optional, per turn, and restricted to a bound task with **central audit storage**.
The Windows VS Code probe used extension `26.51215.40051` with bundled binary
`0.179.0-alpha.5.1`. It demonstrated active capture and subtraction of inherited worker
history. The adapter checks the recorded `codex_vscode` origin and that exact binary
version. Other builds, standalone CLI threads and global logging are outside this adapter.
The [app server](https://developers.openai.com/codex/app-server/) exposes usage
notifications to a connected client. Generating its schema cannot establish a subscription
to an existing VS Code thread.

### Opt in, inspect and stop

Use the [setup commands](#set-up-codex-from-source) or `node bin\kordrun.mjs codex update`
for a previous installation. Use Node with built-in `node:sqlite` available. In Windows
Command Prompt, check with `node -p "typeof process.getBuiltinModule('node:sqlite')?.DatabaseSync"`.
Expect `function`. No receiver, settings change or service is required.

Ask the coordinator to capture usage during the authorized task. Run these Command Prompt
examples **through the bound Codex client**, in the task checkout. Substitute the absolute
installed runtime path supplied by the skill and the returned task path. An ordinary
terminal lacks the client's identity. Never set `CODEX_THREAD_ID` yourself.

```bat
set "RT=<installed plugin-runtime.mjs path>"
set "TASK_PATH=<taskPath>"
node "%RT%" usage "%TASK_PATH%" --capture
node "%RT%" usage "%TASK_PATH%"
node "%RT%" report "%TASK_PATH%"
```

`--capture` pins the active coordinator turn to the original task or open follow-up.
Use it once during **each** requested work turn, after binding and after recording any
follow-up start or continuation. Keep each turn within one scope. Earlier unpinned turns
are excluded. With no flag, `usage` reads saved status without importing more data.

After the outcome, use the next authorized turn in the **same bound thread**, before
rebinding. Reuse the two path values. Run the follow-up report only if that round exists.

```bat
node "%RT%" usage "%TASK_PATH%" --reconcile
node "%RT%" report "%TASK_PATH%"
node "%RT%" report "%TASK_PATH%" --follow-up F001
node "%RT%" sync "%TASK_PATH%"
node "%RT%" sync verify "%TASK_PATH%"
```

Reconciliation refreshes pinned roots in this session and their linked descendants.
It excludes the separate turn used to reconcile. Changed observations append a new
snapshot without editing outcomes. Unchanged observations can be replayed. Keep the
local store if offline and repeat sync when connected. To stop importing, omit both
flags. To restore the previous installed runtime, run `node bin\kordrun.mjs codex rollback`
from the Kordrun checkout. Existing private evidence remains in the audit.

### What the numbers cover

The adapter queries the local `state_5.sqlite` read-only under `CODEX_HOME` or the default
Codex home. It follows native spawn edges from the bound thread, checks checkout and
ancestry, and reads only the referenced local rollout files. It extracts lifecycle and
counter fields without exporting conversation content or raw events. Native identifiers
in the usage snapshot are hashed. A shared `root_turn_id` ties child turns to pinned
work. The worker join uses a session-qualified native UUID or unique agent path.

- In `metrics/agents.json`, read `codex_usage` and compare `rows` with `summary.md`.
  `observed` covers the selected turns. For `partial` or `unavailable`, inspect `issues`,
  each row's cutoff and the dispatch ledger. Check client compatibility and local
  history access for source failures. Reconcile `missing-final` after completion.
  Keep unresolved gaps visible. No status certifies that every feature turn was pinned.
- A fresh thread can start at zero when its first delta agrees with the last update.
  A fork can copy ancestor turns. Their verified counters supply a baseline. Each
  measured field uses the cumulative change from its baseline, checked against
  incremental updates. If a later update omits one counter, the turn can still finish
  with that field unknown. Check `field_coverage` before comparing subtotals. A measured
  zero stays zero. Totals sum known values only.
- Compare provider total with input plus output. Cached input overlaps input and
  reasoning overlaps output. Keep cache writes separate. Never add those breakdowns
  again or replace a discrepant provider total. An impossible subset
  (`inconsistent-subset`) or a total that disagrees with input plus output
  (`provider-total-discrepancy`) makes the measurement partial, even when only
  an increment reveals the problem. A usage update or turn cannot establish
  request counts, retries, billed amounts or quota. Observed thread model and effort
  describe settings at read time. Requested dispatch profiles are separate.
- Resumes can share an instance. A unique dispatch match can identify a repair round.
  Shared calls stay together when the split is unknown. A replacement has a separate
  instance. Unmatched linked work remains unattributed. The cumulative total includes
  follow-ups once. Use `by_scope` for the original task and separate rounds.
  Never add worker, role and instance views together or sum successive snapshots.

### Check one real task

During ordinary work, capture a turn with an implementation worker and reviewer.
Expect a pending final update while the coordinator is active. Reconcile after it ends,
then repeat reconciliation. With unchanged inputs, the same turn keys and totals should
remain. Check each worker's provider change against its baseline and sum the selected
rows once. Verify sync and read back the latest numbered `evidence/codex-usage/`
document using the [review client](AUDIT_REVIEW.md). For Kordrun with a named Codex key,
use the audit UUID, returned relative path and revision. Follow `next_after` with
`--after` on paginated results.

```bat
node bin\kordrun.mjs audit verification --project kordrun --client codex --id "<audit-uuid>"
node bin\kordrun.mjs audit document --project kordrun --client codex --id "<audit-uuid>" --path "<path>" --revision "<number>"
```

Compare the evidence with the saved usage and cutoff. The activity API, request
table and CSV contain no synthetic Codex requests. An empty request feed says
nothing about token consumption. Keep snapshots and identity details out of Git.

## Verify a live installation

Use authorized work in a registered central project. Run the task and follow-up above with
appropriate project-specific scope. Confirm that the ledger shows distinct implementation and
review identities, review coverage, actual checks, both hashed outcomes and the same audit ID.
Check the delivery record against the current PR source SHA. Keep the PR draft while any
acceptance gate is pending.

For Kordrun itself, run the following in Command Prompt from the source checkout on the task
branch. Enter the task ID without the directory, the current 40-character delivery SHA and the
audit UUID when prompted. These commands require the project's configured sync and
[read-only review access](AUDIT_REVIEW.md).

```bat
set /p TASK=Task ID:
set /p HEAD_SHA=PR source SHA:
set /p AUDIT=Audit UUID:
node tools\workflow\plugin-runtime.mjs sync "docs/tasks/%TASK%"
node tools\workflow\plugin-runtime.mjs sync verify "docs/tasks/%TASK%"
node bin\kordrun.mjs audit find --project kordrun --task "%TASK%"
node bin\kordrun.mjs audit find --project kordrun --commit "%HEAD_SHA%" --head "%HEAD_SHA%"
node bin\kordrun.mjs audit summary --project kordrun --id "%AUDIT%" --head "%HEAD_SHA%"
node bin\kordrun.mjs audit verification --project kordrun --id "%AUDIT%"
node bin\kordrun.mjs audit followups --project kordrun --id "%AUDIT%"
```

Both searches must identify the same audit unambiguously. Inspect the returned evidence
revisions with `audit document`. Require zero pending work and successful `sync verify`, which
compares local document hashes and observed request keys with the service. When offline, keep
the durable local queue and repeat sync after reconnecting. This comparison covers only what
this machine captured. Keep prompts, credentials, machine paths and evidence out of public PRs.
