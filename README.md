# Kordrun

Private development tooling for audited coding workflows: planning, critique, implementation,
verification, review, documentation and delivery, with agent and token evidence.

**Status: step 4 extraction and local packaging.** The configuration contract is designed;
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
`private: true` prevents npm publication. The repository and any archive sharing remain private.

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

## Private repository merge checks

GitHub currently rejects required-check rules for this private repository because the account needs
GitHub Pro. CI runs, but failing checks do not technically prevent merging. Keep the repository
private and manually confirm both current-head jobs pass until private-repository protection is
available. See [the recorded setup limitation](docs/tasks/2026-12-05-kordrun-extraction/setup-result.md).
