# Choose a workflow provider

Codex and [Claude](USER_WORKFLOWS.md) use the same [workflow](../plugin/docs/WORKFLOW.md),
project configuration, audit records, verification rules and delivery gates. Choose a provider by
invoking its entry point. Ordinary chats stay outside Kordrun. Claude's existing `/kordrun:task`,
`/kordrun:bug` and `/kordrun:follow-up` commands keep their installation and task history.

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

Run the relevant command from the Kordrun checkout. Update after checking out the desired
source revision. Rollback restores the retained previous installation after an update or removal.
Removal deactivates the three skills and retains inactive files for recovery. Use `recover`
after an interrupted operation. Preserve any local modifications if an ownership check fails.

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
remain unknown. The adapter neither scans conversations nor sends events to Claude's collector.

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
