# Kordrun

Development tooling for audited coding workflows: planning, critique, implementation,
verification, review, documentation and delivery, with agent and token evidence.

See the [architecture diagrams](docs/ARCHITECTURE.md) for the workflow, audit storage and access rules.
When a change affects these paths, update the diagrams in the same pull request.

**Status: user-level task/bug/follow-up workflows, configuration loader and its consumers (task startup and resume, verification, delivery context, CI readiness, agent profiles, task overrides, the legacy start-task CLI and validator profiles), machine-local resolution and the Kordrun names with legacy-name compatibility implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). The plugin runtime consumes it for task startup and resume: a valid
file sets the remote, branches, task root and scratch directory, and each task keeps immutable
`config-resolution` audit records. For configured tasks the test, commit and CI skills also use the configuration: the runtime
renders the configured commands for the agent's own shell tool (only `verify run` executes committed version 2 commands, in one call), checks verification evidence, supplies
the delivery remote, branches and slug, and evaluates exact-head CI readiness, deriving the workflow inventory from the workflow files. Dispatch also evaluates the configured agent profiles
(model alias and effort sent as parameters, installed `maxTurns` verified against the configured cap, unsatisfiable roles blocked); that path is covered by fixture tests only.
`runtime override` records explicit user-instruction overrides, including local-commit delivery. The machine-local
file, the `KORDRUN_*` variables (with `DAYFLOW_*` fallback) and the store selection rules are described in
[USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md). The closeout behavior is fixture-tested; live Dayflow and Claude results are in the
[roadmap checklist](docs/WORKFLOW_PLATFORM_ROADMAP.md), and hosted CI results are reported in the pull request. Full YAML parsing of workflow files and cross-machine resume (step 13) remain planned. Central audit storage for new records (roadmap steps 11-12) is delivered for projects that opt in with configuration version 3 `audit.storage: central`: a private `service/` package with a pinned `pg` (not part of the shipped root package, release tarball or plugin artifact), PostgreSQL migrations with append-only evidence, a local-first sync store and the `runtime sync` and `runtime summary` commands ([AUDIT_BACKEND.md](docs/AUDIT_BACKEND.md)). Windows and WSL live probes verified PostgreSQL capture during the rollout. Historical Kordrun audits were imported and verified through a backup restore. Sync resilience (crash-safe owner locks for the audit sync, `runtime sync --deadline-seconds`, failure categories and `sync unlock`, and the `kordrun sync-launcher` monitor; Refs #26) is fixture-tested only, with no live Dayflow or Claude acceptance. In the maintainer's WSL deployment, linger and the service restart drop-in were applied without a restart; the launcher, its health check and notifications are not deployed, and reboot resilience is not demonstrated: the [reboot acceptance procedure](docs/AUDIT_BACKEND.md#reboot-acceptance-procedure) is pending. Project-scoped full-text and literal audit search (roadmap step 14 search: `kordrun audit search`, migration 0003, the in-service indexer and the `search-index` operator commands; [AUDIT_BACKEND.md](docs/AUDIT_BACKEND.md#search-index), [AUDIT_REVIEW.md](docs/AUDIT_REVIEW.md#search-the-audit)) is fixture-tested and real-PostgreSQL-tested locally and is not deployed, with no live Dayflow or Claude acceptance; the MCP tool list is unchanged. [Monitoring v1](docs/AUDIT_REVIEW.md#monitor-a-workflow-from-windows) adds a temporary local viewer and downloadable per-task report over the existing review API. The [archived Git revision](https://github.com/mmihaylov94/kordrun/tree/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks) preserves historical evidence links. Hosted CI results are reported in the pull request. Real-PostgreSQL tests use disposable clusters or per-run schemas in a development database, never `kordrun`. Plugin artifact build, verification and install by path are implemented and fixture-tested; their live acceptance is tracked in the step 6 checklist of the roadmap. The packaged `kordrun` command (release tarball from `npm run release:pack`; init, check, update, rollback, remove, recover, status, doctor, service, project, report, telemetry, sync-launcher) and the F-05 collector identity are implemented and fixture-tested; accepted in isolated live runs (roadmap step 7 checklist), and hosted CI results are in the pull request. Permission profiles (step 8: `kordrun permissions preview|apply|status|remove`, user-level, static, applied only by explicit `apply`) are fixture-tested; live acceptance is recorded in the roadmap step 8 checklist. Verification reuse and coverage (configuration schema version 2, `verify select --prior/--context`, route explanations), scoped device acceptance evidence with CI-readiness device reasons, and progress and stall detection (`runtime progress`) are implemented and fixture-tested; live Dayflow and Claude acceptance has not been done (see [USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md#diagnostics-and-recovery)). The lightweight default route (enforced route records, `--full` or a recorded escalation for the full workflow), batched audit recording, `verify run` and `ci wait` are implemented and fixture-tested, with one live Dayflow pilot recorded in the task audit (follow-up F001: lightweight and escalated routes, real Gradle and adb through `verify run`, a real `ci wait`; one run each, under shared load). Project skill selection and project specialist agents (`runtime routing`, configuration schema version 2 `agents.specialists`, the dispatch `agent`/`skills` and result `reported_application` audit fields) and the compact test-writer protocol are fixture-tested only, with no live Dayflow or Claude acceptance. Verification coordination (issue #22: `verify run` joining and queueing, writer-dispatch gate, per-worktree `exclusive_group` locks, `--rerun --reason`, `verify focused`, `verify stats`, `repair-round` records and review coverage) is fixture-tested only, with no live Dayflow or Claude acceptance (see [USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md#project-skills-and-specialist-agents)).

## Monitor all projects

After [one-time setup on the database host](docs/DASHBOARD.md), open the bookmarked private HTTPS URL
with the owner browser certificate. **All projects** shows stored activity across the audit database.
Select a task to inspect its timeline, evidence revisions and report. The sortable
[Claude usage breakdown](docs/DASHBOARD.md#claude-usage) shows coordinator and worker shares,
roles, observed models and effort, compaction, unassigned requests and gaps. It requires
[migration 0004 and updated dashboard grants](docs/AUDIT_BACKEND.md#claude-usage-upgrade-and-rollback).
This works while the laptop and
WSL are offline. New uploads still require ingestion. The service is implemented here and awaits deployment.
It runs separately from the packaged CLI and has no access to agent keys.

## Read a central audit

For a task that never uploaded, [review this user's local evidence](docs/AUDIT_REVIEW.md#offline-pr-review)
with `kordrun audit find --local --project example --repo owner/repo --pr 42`.
This works outside a checkout on Windows or WSL with the configured sync store.
Central history remains authoritative. Local review never contacts the service.
If `find` reports `incomplete: true`, some entries could not be checked. Review the
warnings and use a known audit UUID with `--id` to inspect evidence. Zero or one
match in an incomplete search cannot establish absence or uniqueness.

Owners can [enable review access once per project](docs/AUDIT_REVIEW.md#manage-review-access-from-windows)
and use `kordrun audit access grant`, `list` and `revoke` from Windows without a database login.
Keep the management file separate from agent credentials.

Use [the review client](docs/AUDIT_REVIEW.md) from a trusted Windows or WSL host. A separate
`audit:read` key, issued after migration 0002, lets `kordrun audit` and `kordrun mcp serve` retrieve
project evidence without a local task store. The MCP server uses stdio. No listener or client registration is
installed automatically. `kordrun audit search` (CLI only, not an MCP tool) searches a project's redacted audit text once
the service has indexed it. The CLI and protocol are tested with isolated clients and disposable PostgreSQL.
Live agent setup and service rollout remain operator steps.

To [monitor a workflow from Windows](docs/AUDIT_REVIEW.md#monitor-a-workflow-from-windows),
use the packaged CLI with an existing named review key. For Kordrun, run
`kordrun audit monitor --project kordrun --client codex --repo mmihaylov94/kordrun`
in Command Prompt, open the printed loopback URL and press **Ctrl+C** in that window to stop.
Select a task to inspect its timeline, server receipts and observed usage or download the report.

## Build a private release

Run `npm run release:bundle` from a reviewed Git revision with Node.js 22+ and npm.
The [bundle guide](docs/RELEASE.md) covers offline verification, Windows CMD setup and
server prerequisites. The manifest links a dependency-free client tarball and a separate
server archive. Copy only the verified component you need. Neither needs a Kordrun
checkout at run time. Building, verifying and installing the npm package leave providers
and services inactive.

To review a version before publication, follow [Prepare a GitHub Release](docs/RELEASE.md#prepare-a-github-release).
The manual workflow defaults to a read-only preview on main. Creating a draft
requires a separate selection. Only an owner publishes the release.

## Manage the installed client

Follow the [offline Windows CMD guide](docs/RELEASE.md#manage-an-offline-client)
to bootstrap a trusted local release. Use `kordrun client plan` before
`kordrun client apply`. Choose `--providers codex`, `claude` or `both` on first
setup. Add `--collector` only if you want to enable it with Claude. Updates preserve
the installed selection. `kordrun client rollback` switches the CLI and selected
components together. Keep the separate trusted bootstrap for recovery.
For a [lock refusal](docs/RELEASE.md#diagnose-a-lock-refusal), inspect
`refusals[].lock` in JSON output before retrying.

## Develop and verify

Node.js 22+ and Git are required. The root package has no npm dependencies; the private `service/` package has one (`pg`) and is installed with `npm ci --ignore-scripts --prefix service` for ingestion, the owner dashboard and real-PostgreSQL tests.

```sh
npm run check
npm run pack:local
```

On Windows the configured pre-commit command is `npm run check:local`. It validates the
definitions and shard inventory, then runs the [local selection](docs/CI.md#local-windows-checks).
Also test the behavior you changed. Both full CI checks must pass on the PR head before readiness.
Use `npm run check` on either platform to run the complete local suite.

For a focused check of the plugin inventory, collector identity, audit boundaries and
configuration contract, run `node --test tests/audit-invariants.test.mjs tests/config-contract.test.mjs`.
The [full check](docs/CI.md#test-order) runs structural tests first by default. If they fail,
the remaining tests stay unrun. After a repair, run the full check on the corrected content.
By default, [local Windows checks](docs/CI.md#local-windows-checks) run up to three
test files at once and save per-file timings under `dist/check-<unique>/`.

The archive is `dist/kordrun-<version>.tgz` (the version is printed by the command). It can be installed from a local path without an
npm account or registry publication:

```sh
npm install --ignore-scripts --offline --no-audit --no-fund /absolute/path/to/kordrun-<version>.tgz
```

The npm archive is a development snapshot. npm installation alone copies files without activation.
Use the explicit [user-level workflow installation](docs/USER_WORKFLOWS.md) to enable `/kordrun:task`,
`/kordrun:bug` and `/kordrun:follow-up` across local projects. It does not install services or replace the Dayflow collector.
`private: true` prevents npm publication. The source repository is public; package distribution
requires separate owner authorization for public release.
The release tarball (`npm run release:pack`, installed with `npm install -g --offline --ignore-scripts <tgz>`) and the `kordrun`
command are described in [USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md#packaged-command-line). It manages a Windows scheduled task or a WSL2 systemd user service. Each runs in its own environment and writes to its local audit store.

## Codex workflows

With the installed client run `kordrun codex setup` and `kordrun codex doctor --json`.
For source setup, replace `kordrun` with `node bin/kordrun.mjs`. In a fresh Codex thread use
`$kordrun-task` or `$kordrun-bug` with the full request. Use `$kordrun-follow-up`
with the returned task path for corrections. These opt-in skills share the workflow
and audit runtime with Claude. They require native Codex subagents and a client
that supplies `CODEX_THREAD_ID`. Installation
checks do not establish client discovery or telemetry coverage.
See [provider setup, examples and rollback](docs/PROVIDERS.md).
For a central audit, you can explicitly [measure selected Codex turns](docs/PROVIDERS.md#measure-codex-usage)
in a compatible Windows VS Code client. Capture is off by default. Reports separate observed
turn totals from Claude request counts and flag gaps, including the active turn's pending final update.

## Claude workflows

Run `npm run plugin:install`, then start a fresh Claude conversation in the project and invoke
`/kordrun:task <request>` or `/kordrun:bug <report>`. Paste the command and the full multiline request
as one message; Claude can load the explicitly requested skill without a separate command step. The lightweight route is the default; add `--full` for the full planner/critic workflow. See [setup, audit and bootstrap limits](docs/USER_WORKFLOWS.md).
For review corrections, use `/kordrun:follow-up docs/tasks/<task-id>` with the full prompt in the
original conversation. It reuses available agents and appends a numbered audit round.
Each task and follow-up preserves a [final outcome report](plugin/docs/OUTCOMES.md) with an integrity
hash, including changes, verification, limitations and next steps. This is not a full chat transcript.
Without `kordrun.config.json` the workflows use `origin`, its default branch and `docs/tasks/`. A committed, valid
file is enforced for startup and resume, and an invalid one stops the command instead of falling back. Recorded overrides and machine-local settings apply to every later command. No global
permission changes or npm publication are needed.

## Layout

- `plugin/`: portable skills, agent profiles, gated lifecycle hooks and shared protocol.
- `tools/workflow/`: extracted Node tools and tests; unconfigured projects keep the legacy defaults. Also the
  configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`),
  `project-context.mjs` (its runtime consumer), `machine-local.mjs` and `ci-inventory.mjs`.
- `templates/dayflow/.claude/`: inactive agent, skill and hook definitions; not automatically loaded.
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: authoritative reusable configuration design.
- `docs/CONFIG_LOADER.md`: the implemented loader API, diagnostics, limits and what is not yet consumed.
- `docs/workflow-config/`: schema, inactive examples and implementation acceptance cases.
- `provenance/dayflow-extraction.json`: pinned source revision, hashes and extraction adaptations.
- `docs/tasks/`: Kordrun's own task records; historical Dayflow audits remain in Dayflow.

Use [the roadmap](docs/WORKFLOW_PLATFORM_ROADMAP.md), [extraction notes](docs/EXTRACTION.md)
and [CI guide](docs/CI.md) for what is delivered and what remains.
Imported Dayflow guides are reference material; their setup commands are not generalized Kordrun setup.

## Merge checks

The active [Protect main ruleset](https://github.com/mmihaylov94/kordrun/rules/28811356) requires a PR,
an up-to-date branch, resolved review conversations, and successful Linux and Windows tooling checks
from GitHub Actions. It has no bypass actors and blocks main deletion and force-pushes. Squash is the
allowed merge method. See [the visibility and protection record](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-05-kordrun-extraction/public-repository.md).
