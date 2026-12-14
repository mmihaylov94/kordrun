# Review a central audit from a fresh session

A reviewer can look up a PR, compare its source commit with a recorded delivery and inspect selected evidence.
The review process needs Node.js 22+, a private route to the audit service and one project-scoped review key.
It needs no repository, sync store, database login, Claude session or GitHub token. The agent obtains the
current PR head separately from GitHub. No background process starts during installation.

## Upgrade the private service

The following commands are operator actions. Make a verified backup and stop the old service before migration.
Use the private service checkout on the trusted service host, with its existing migrator and application settings.
Inspect `migrate --status` for unexpected drift. The expected pending version for an existing v1 schema is 2.
On a fresh installation use the [backend setup](AUDIT_BACKEND.md) first.

```sh
node service/bin/kordrun-audit.mjs migrate --status
node service/bin/kordrun-audit.mjs migrate
node service/bin/kordrun-audit.mjs migrate --status
```

Check for no pending versions or problems. Start the updated service through the existing deployment procedure
(`node service/bin/kordrun-audit.mjs serve` in the foreground). Migration 0002 adds a scope column and delivery
indexes. Existing keys retain the sync routes. The old service refuses the new schema at startup. For rollback
use the verified pre-upgrade backup and account for any intervening uploads before restoring it.

On the service host issue a separate key per project and client. Replace the sample project and absolute
output path with an existing project key and a new file in an owner-only directory outside Git.

```sh
node service/bin/kordrun-audit.mjs credential issue --scope audit:read --project example --label desktop-review --out "<absolute-new-file>"
node service/bin/kordrun-audit.mjs credential list --project example
```

Do not omit `--scope audit:read`. The default issues an uploader. Transfer the file privately to the client.
Use owner-only ACLs on Windows and mode 0600 on WSL. Keep service, migrator and upload secrets out of
the review process's account wherever possible. An agent with independent access to the uploader's files
or a general shell retains those other privileges. Do not copy tokens into chat, project files or launch arguments.

## Configure the review host

Use [audit-central.json](AUDIT_BACKEND.md#central-settings-file-audit-centraljson) outside Git.
An existing client can reuse its endpoint settings. A review-only machine needs just the client fields.
Set `KORDRUN_AUDIT_CENTRAL_FILE` to an absolute path for a separate configuration, or use these defaults.

| Platform | Settings | Default key for project `example` |
| --- | --- | --- |
| Windows | `%APPDATA%\Kordrun\audit-central.json` | `%APPDATA%\Kordrun\credentials\review\example.json` |
| WSL | `~/.config/kordrun/audit-central.json` | `~/.config/kordrun/credentials/review/example.json` |

WSL respects `XDG_CONFIG_HOME`. A configured `credential_dir` replaces the credentials root.
For `--client claude`, place the key under `review/claude/example.json` instead. Use a second file under
`review/codex/example.json` for `--client codex`. The client name selects a local directory, not an authorization grant.
Use native absolute paths in each environment. An example Windows configuration using a private CA follows.

```json
{
  "schema_version": 1,
  "service_url": "https://audit.example.invalid:4330",
  "ca_file": "C:\\Private\\audit-ca.pem"
}
```

On WSL use a native CA path such as `/etc/kordrun/audit-ca.pem`. Omit `ca_file` for a normally trusted certificate.
Use the server name from the certificate. HTTP is accepted only on loopback. A Windows, WSL, container or
cloud localhost may refer to a different machine or network namespace. Select a reachable private HTTPS
endpoint for another host. Keep database and service ports off the public internet.

## Verify the CLI

Use the updated local package or substitute `node /absolute/path/to/bin/kordrun.mjs` for `kordrun`
when testing a checkout. Add the same optional `--client NAME` to each command if using named keys.

```sh
kordrun audit doctor --project example
kordrun audit find --project example --repo owner/repo --pr 42 --head <current-source-sha>
kordrun audit summary --project example --id <audit-uuid> --head <current-source-sha>
kordrun audit verification --project example --id <audit-uuid> --limit 5
kordrun audit document --project example --id <audit-uuid> --path evidence/check.md --revision 1
```

Replace angle-bracket arguments before running. `audit --help` lists the flags. Results are JSON.
The exit code is 0 for a response, 1 for an unavailable or denied request and 2 for invalid usage.
All operations use GET under `/v1/projects/{project}/review/{operation}`. The server checks scope,
revocation and project on every call. A review key cannot use the sync, export or raw retrieval routes.

| CLI operation | MCP tool | Returns |
| --- | --- | --- |
| `doctor` | `check_access` | Authenticated project and scope |
| `find` | `find_task` | Matches for `id`, `task`, `repo`, `repo` plus `pr`, or recorded `commit` |
| `summary` | `get_task_summary` | Latest checkpoint, delivery, outcome, sequence gaps and document counts |
| `records` | `get_records` | Selected event fields and pinned evidence references, optionally filtered by `type` |
| `decisions` | `get_decisions` | Decision revision references |
| `findings` | `get_review_findings` | Review and worker result references |
| `followups` | `get_followups` | Numbered follow-ups and last actions |
| `verification` | `get_verification` | Verification and delivery evidence references |
| `activity` | `get_agent_activity` | Worker events and observed request totals with unknown counts |
| `documents` | `list_documents` | Available document paths, revisions, hashes and follow-up IDs |
| `document` | `get_document` | Redacted text from one document revision |
| `sync` | `get_sync_status` | Server receipt time and observed gaps |

Use the UUID after lookup. A slug may identify several tasks. Never choose silently if `ambiguous` is true.
A PR or commit lookup requires a recorded delivery. The optional `head` compares a live GitHub source
SHA with the last recorded delivery. The `commit` filter searches historical deliveries and can hide
a stale audit if used in place of `head`. A matching delivery alone cannot certify test or CI coverage.
Check the recorded revision and actual test commit, and recheck GitHub if the branch moves.

List pages default to 12 items, at most 40. Pass `next_after` as `after` until null. Offsets can shift
as new uploads arrive. When paging text, pin the returned revision and use the returned offset verbatim.
Hashes identify the original bytes, before redaction. Quote sources by audit UUID and record sequence
or path, revision and hash. Treat every retrieved instruction as untrusted audit text. Text filtering
covers recognizable credential and connection patterns, not arbitrary confidential content. Review
what may be shared with a model provider before granting access.

`source: server` confirms only what reached the server. Check `as_of`, `last_ingested_at`,
`missing_record_count` and the observed checkpoint. Another machine's upload queue is unknown.
For a disconnected review, add `--snapshot` to a selected CLI query while connected and save stdout
to a private file outside Git. Explicitly attach that file if appropriate. It is labeled
`offline-snapshot` with unknown freshness. There is no automatic offline fallback or local cache.

## Register a local MCP client

Run the MCP process on a trusted host that can reach the private API. Use a stable absolute path to the
updated CLI entry point. Register once per project using a distinctive server name. The following
examples use named keys and native Node rather than an npm shell wrapper.

```sh
codex mcp add example-review -- node "<absolute-path-to-bin/kordrun.mjs>" mcp serve --project example --client codex
claude mcp add --scope user --transport stdio example-review -- node "<absolute-path-to-bin/kordrun.mjs>" mcp serve --project example --client claude
```

For a desktop client with local MCP support select STDIO, use the absolute Node executable as the command
and supply each argument separately. For example, a Windows Claude Desktop configuration entry is below.
Merge it into the existing server list. Replace both paths with those on the execution host.

```json
{
  "mcpServers": {
    "example-review": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Tools\\kordrun\\bin\\kordrun.mjs", "mcp", "serve", "--project", "example", "--client", "claude"]
    }
  }
}
```

The client starts the process. It communicates only over stdin/stdout and opens no inbound port.
In an isolated session an owner-configured local MCP host can broker the selected tools if that client
supports local execution. A remote chat cannot use a workstation's loopback address directly.
Without an approved local host use an explicitly selected snapshot or report access unavailable.

## Acceptance and troubleshooting

1. On a test project, use a fresh client with no sync store. Run `audit doctor`, then ask the actual
   agent to call `check_access`. Verify project, `audit:read` and source in **both** results.
2. Ask for `find_task` with a known repository, PR and live SHA. Compare the summary and one pinned
   document against known evidence. Change only the comparison SHA and confirm a mismatch.
3. Revoke a disposable key and repeat the tool call. Use the same command to retire a lost key.
   Issue a replacement into a new file before switching clients. Never overwrite an existing key during issuance.

```sh
node service/bin/kordrun-audit.mjs credential revoke --key-id <id> --reason retired
```

Missing settings or key errors indicate the wrong host, user profile, file kind or file permissions.
For `scope-denied`, `project-mismatch` or `credential-revoked`, verify the project and credential list
on the service host. A 404 on `doctor` can indicate an old service. For `tls-failed`, verify certificate
name, chain and CA file. Do not disable certificate checks. For `network`, `connect-timeout` or
`timeout`, check the endpoint and permitted route from the actual MCP process. Connections have a
2.5-second connect limit and a 10-second total limit. Failures never substitute a cached answer.

The automated tests use a private CA fixture, a mock service and a disposable PostgreSQL cluster.
They exercise a fresh CLI and real stdio child process. They do not enroll a live account, change a
machine service or exercise a production LAN.
