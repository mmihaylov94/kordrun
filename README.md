# Kordrun

Development tooling for audited coding workflows: planning, critique, implementation,
verification, review, documentation and delivery, with agent and token evidence.

**Status: step 4 extraction and local packaging complete.** The configuration contract is designed;
the loader, generalized Claude plugin and portable installation/update commands are not implemented.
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

This is a development snapshot, not an installed cross-project workflow. There is no `kordrun`
command or automatic setup yet. Installation copies the package; it does not register repositories,
activate Claude hooks, install services or replace the existing Dayflow collector.
`private: true` prevents npm publication. The source repository is public; package distribution
remains local, with no npm publication or hosted package release.

## Layout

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
