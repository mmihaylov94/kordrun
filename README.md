# Kordrun

Development tooling for audited coding workflows: planning, critique, implementation,
verification, review, documentation and delivery, with agent and token evidence.

**Status: user-level task/bug/follow-up workflows, configuration loader, configuration-aware task startup and resume, configuration-aware verification, delivery context and CI readiness, and configuration-aware agent profiles implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). The plugin runtime consumes it for task startup and resume: a valid
file sets the remote, branches, task root and scratch directory, and each task keeps immutable
`config-resolution` audit records. For configured tasks the test, commit and CI skills also use the configuration: the runtime
renders the configured commands for the agent's own shell tool (it never executes them), checks verification evidence, supplies
the delivery remote, branches and slug, and evaluates exact-head CI readiness. Dispatch also evaluates the configured agent profiles
(model alias and effort sent as parameters, installed `maxTurns` verified against the configured cap, unsatisfiable roles blocked); that path is covered by fixture tests only.
Remaining consumer migration (validator profiles, the legacy start-task CLI), user-instruction override recording, YAML-based workflow discovery, the
machine-local file format, the `DAYFLOW_*` rename, Dayflow activation and collector installation/update packaging remain unimplemented.

## Develop and verify

Node.js 22+ and Git are required. The package has no npm dependencies.

```sh
npm run check
npm run pack:local
```

The archive is `dist/kordrun-0.1.0-dev.0.tgz`. It can be installed from a local path without an
npm account or registry publication:

```sh
npm install --ignore-scripts --offline --no-audit --no-fund /absolute/path/to/kordrun-0.1.0-dev.0.tgz
```

The npm archive is a development snapshot. npm installation alone copies files without activation.
Use the explicit [user-level workflow installation](docs/USER_WORKFLOWS.md) to enable `/kordrun:task`,
`/kordrun:bug` and `/kordrun:follow-up` across local projects. It does not install services or replace the Dayflow collector.
`private: true` prevents npm publication. The source repository is public; package distribution
remains local, with no npm publication or hosted package release.

## Claude workflows

Run `npm run plugin:install`, then start a fresh Claude conversation in the project and invoke
`/kordrun:task <request>` or `/kordrun:bug <report>`. Paste the command and the full multiline request
as one message; Claude can load the explicitly requested skill without a separate command step. See [setup, audit and bootstrap limits](docs/USER_WORKFLOWS.md).
For review corrections, use `/kordrun:follow-up docs/tasks/<task-id>` with the full prompt in the
original conversation. It reuses available agents and appends a numbered audit round.
Each task and follow-up preserves a [final outcome report](plugin/docs/OUTCOMES.md) with an integrity
hash, including changes, verification, limitations and next steps. This is not a full chat transcript.
Without `kordrun.config.json` the workflows use `origin`, its default branch and `docs/tasks/`. A committed, valid
file is enforced for startup and resume, and an invalid one stops the command instead of falling back. No global
permission changes or npm publication are needed.

## Layout

- `plugin/`: portable skills, agent profiles, gated lifecycle hooks and shared protocol.
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now, plus the
  configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`)
  and `project-context.mjs`, its only runtime consumer.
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
allowed merge method. See [the visibility and protection record](docs/tasks/2026-12-05-kordrun-extraction/public-repository.md).
