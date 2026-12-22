# Kordrun architecture

Kordrun runs a coding workflow in the provider session you choose. The project supplies
the rules. The provider runs the agents. Kordrun records their work and checks the
evidence for delivery. A project can keep its audit in Git or opt into a private
audit service.

## Distribution

A single Git snapshot produces [two private archives](RELEASE.md). The client includes
the workflow runtime, explicit provider setup and the optional collector. The server
carries the audit API, operator tools and dashboard with just their shared modules.
They keep the same relative paths as the source tree. Only the server needs `pg`.
The release manifest binds both file sets to one canonical identity while recording
transport checksums separately. A server change can therefore leave client rollback
and provider identities intact. Neither archive supplies deployment credentials.

## System map

```mermaid
flowchart TD
    codex["Codex skills"] --> runtime
    claude["Claude Code plugin"] --> runtime
    config["kordrun.config.json"] --> runtime
    runtime["Local workflow runtime"] --> code["Git working tree"]
    runtime --> evidence["Task evidence"]
    code -->|Authorized push| pr["GitHub pull request"]
    pr --> ci["CI checks and human review"]
    evidence -->|Default| repo["Task folder in the repository"]
    evidence -->|Central| store["Local sync store outside Git"]
    store -->|Upload| api["Private audit API"]
    offline["Audit CLI with --local"] -->|Read only| store
    offline -->|Report skipped entries| partial["Incomplete results with warning counts"]
    reader["Review CLI or local MCP"] -->|Read| api
    browser["Local browser"] -->|Loopback| monitor["Temporary monitoring CLI"]
    monitor -->|Review key| api
    monitor -.->|Matching local queue metadata| store
    api --> db[("PostgreSQL")]
    owner["Owner browser"] -->|Private HTTPS and client certificate| web["Dashboard on Lenovo"]
    web -->|Read stored history| db
```

The two audit paths are alternatives. With central storage, the code still travels
through Git. A pull request can identify the work by its commit, while the detailed
evidence stays outside the checkout. The review client can run on a different trusted
host with access to the API.

The runtime and local store live where you run the workflow. For example, a Windows
client can sync to an API running in WSL2, with PostgreSQL on a separate server.
The [Windows sync launcher](AUDIT_BACKEND.md#scheduled-sync-and-monitoring) can
retry pending uploads. The operator deploys the service and schedules backups
separately from installing the provider tools.

## From request to pull request

| Entry point | Codex | Claude Code |
| --- | --- | --- |
| New task | `$kordrun-task` | `/kordrun:task` |
| Bug report | `$kordrun-bug` | `/kordrun:bug` |
| Numbered follow-up | `$kordrun-follow-up` | `/kordrun:follow-up` |

Both [provider installations](PROVIDERS.md) use the [same workflow](../plugin/docs/WORKFLOW.md).
Each provider has its own installation and session binding. A follow-up keeps the
original provider and audit ID and adds a numbered round. Ordinary chats stay outside
the workflow.

```mermaid
flowchart TD
    start["Coordinator selects a route"] -->|Lightweight| work
    start -->|Full or escalated| plan["Planner and critic"]
    plan --> work["Implementation and tests"]
    work --> review["Independent code review"]
    work --> verify["Configured verification"]
    review --> gate{"Both passed?"}
    verify --> gate
    gate -->|Repair needed| work
    gate -->|Yes| delivery["Authorized delivery"]
```

The coordinator reads the committed [project configuration](WORKFLOW_CONFIG_CONTRACT.md),
selects workers and records decisions. The default route is lightweight. Use
`--full` for full planning. For a bug, establish the failure before fixing it.
After a repair, the coordinator checks which review and verification evidence
still covers the changed files. For a pull request, [CI](CI.md) evaluates the
pushed commit. A local verification result alone cannot establish CI readiness.

## Where the audit lives

| Storage mode | What the project keeps | What happens when the service is offline |
| --- | --- | --- |
| Repository (default) | Task folders under `tasks.root` | The workflow needs no audit service. |
| Central (schema 3, `audit.storage: central`) | Only a summary file if enabled | The local store keeps revisions and pending batches for a later sync. |

In central mode, the task path is a handle. The runtime writes prompts, decisions,
worker results, reviews, verification and [outcomes](../plugin/docs/OUTCOMES.md)
to the local store. Automatic sync, an explicit sync or a scheduled run can
upload the evidence. For `verify run`, automatic sync uses the validated task path even
when options come first. Usage errors do not trigger sync. A failed check still
produces evidence for that task. Server review sees only what the service has received.
[Offline review](AUDIT_REVIEW.md#offline-pr-review) reads the current user's local evidence
without contacting the API. It cannot establish the freshness of central history.

Usage evidence depends on the provider.

- **Codex** can capture [selected turn totals](PROVIDERS.md#measure-codex-usage)
  from a compatible local client for central tasks. Capture requires opt-in.
  Reconciliation can pick up the final update after a turn ends.
- **Claude Code** can send request telemetry to a [local collector](USER_WORKFLOWS.md)
  in the environment where Claude runs. Windows uses Task Scheduler and WSL2 uses
  a systemd user service for managed collectors.

Keep turn totals separate from request counts. Missing observations mean unknown usage.

## Who can read or write central evidence?

```mermaid
flowchart TD
    uploader["Local sync client"] -->|Project sync key| ingest["Upload and verify"]
    cli["Audit CLI"] -->|Review key| read["Read project evidence"]
    monitor["Monitoring CLI"] -->|Review key| read
    mcp["Local MCP over stdio"] -->|Review key| read
    owner["Owner CLI"] -->|Project management key| manage["Manage review grants"]
    subgraph service["Audit API"]
        manage --> app
        ingest --> app["Application role"]
        read --> app
    end
    app --> db[("PostgreSQL")]
    admin["Operator CLI"] -->|Migrator role| db
    browser["Owner certificate"] -->|Private HTTPS| dashboard["Dashboard process"]
    dashboard -->|Dedicated SELECT grants| db
    dashboard -->|Claude usage| projection["Task request view · migration 0004"]
    app -->|Project-scoped activity| projection
    projection -->|Classify in PostgreSQL| db
```

- **[Owner dashboard](DASHBOARD.md)** is a separate service proposed for Lenovo. The owner
  explicitly authorizes all registered projects, including future ones. The service checks a trusted
  client certificate and the current owner fingerprint for every request. It reads stored history
  directly with a restricted database login. Ingestion and Windows or WSL can be offline.
  PostgreSQL resolves request attribution inside a restricted view. Only grouped measurements
  and safe labels enter the shared monitor report. The dashboard login cannot select raw requests.
  Deployment is pending.
- **Sync** uses a project key with the `sync` scope to submit batches and verify
  receipts. A successful upload does not grant review access.
- **Review** uses a separate `audit:read` key for one project. `--client` selects
  a local credential file. The service checks the key's project and scope.
  A missing review key never falls back to the sync key. The
  [review tools](AUDIT_REVIEW.md) return scoped records and redacted document text.
  Full-text and literal search are available through the CLI only.
- **[Monitoring](AUDIT_REVIEW.md#monitor-a-workflow-from-windows)** uses the same review client.
  The local process keeps the key and builds one task report for the browser and JSON download.
  It can also read matching upload metadata on this machine. It never initiates a sync.
- **Review management** is optional. The [owner command](AUDIT_REVIEW.md#manage-review-access-from-windows)
  presents a separate project key to the API. A restricted database function checks
  that key and manages only the project's delegated read grants. MCP cannot call it.
- **Administration** uses the separately installed [service package](AUDIT_BACKEND.md)
  for migrations, project setup, management key activation and recovery. The API
  runs with the application role. Clients need no PostgreSQL password.

PostgreSQL preserves evidence as append-only records and revisions. The service builds
a [search index](AUDIT_BACKEND.md#search-index) from redacted material. Indexing can
lag behind uploads. To review a PR, match its current source commit to the recorded
delivery and check the referenced verification, even when search returns a match.
