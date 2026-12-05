# Kordrun

Development tooling for audited coding workflows: planning, critique, implementation,
verification, review, documentation and delivery, with agent and token evidence.

**Status: user-level task/bug/follow-up workflow bootstrap implemented.** The configuration contract is designed;
its loader, full consumer migration and collector installation/update packaging remain unimplemented.
The selected project configuration filename is `kordrun.config.json`; no tool consumes it yet.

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
The bootstrap uses `origin`, its default branch and `docs/tasks/`; it refuses active configuration
until the loader is implemented. No global permission changes or npm publication are needed.

## Layout

- `plugin/`: portable skills, agent profiles, gated lifecycle hooks and shared protocol.
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now.
- `templates/dayflow/.claude/`: inactive agent, skill and hook definitions; not automatically loaded.
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: authoritative reusable configuration design.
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
