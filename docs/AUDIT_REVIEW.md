# Review a central audit from a fresh session

A reviewer can look up a PR, compare its source commit with a recorded delivery and inspect selected evidence.
For [offline PR review](#offline-pr-review), use the explicit local CLI mode below.
The default server mode needs Node.js 22+, a private route to the audit service and one project-scoped review key.
It needs no repository, sync store, database login, Claude session or GitHub token. The agent obtains the
current PR head separately from GitHub. No background process starts during installation.

For owner monitoring, open the [private dashboard](DASHBOARD.md) after deployment. One bookmark
covers all registered projects. The browser uses a dedicated client certificate. The project-scoped
clients below retain their existing key requirements, including the [temporary Windows viewer](#monitor-a-workflow-from-windows).

## Offline PR review

Use `--local` on the Windows or WSL host where Codex or Claude Code recorded the task.
The installed CLI can run outside Git, including before the first successful upload.
It reads the current OS user's [configured sync store](WORKFLOW_CONFIG_CONTRACT.md#19-central-audit-settings-audit-centraljson)
with that user's filesystem permissions. Use local storage, including for the settings file.
UNC and device paths are refused. Mapped drives and remote mounts may look like local disks.
No review key, server, PostgreSQL process or GitHub connection is needed.

In Windows CMD, replace the example values with the current source commit obtained separately,
the audit UUID returned by `find` and a path returned by `verification`. If the current head is
unavailable, omit `--head` and report unknown coverage.

```bat
set "HEAD_SHA=0123456789abcdef0123456789abcdef01234567"
kordrun audit find --local --project example --repo owner/repo --pr 42 --head %HEAD_SHA%
set "AUDIT_ID=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
kordrun audit summary --local --project example --id %AUDIT_ID% --head %HEAD_SHA%
kordrun audit records --local --project example --id %AUDIT_ID% --type delivery
kordrun audit verification --local --project example --id %AUDIT_ID%
kordrun audit document --local --project example --id %AUDIT_ID% --path "evidence/001-verification.json"
kordrun audit sync --local --project example --id %AUDIT_ID%
```

The same CLI arguments work in WSL using literal values or shell variables.
`find` also accepts `--task` (ID or slug), `--id` and `--commit`. Resolve every ambiguous
match before choosing an audit. PR and commit selectors must match the same delivery.
`--head` compares the latest delivery for that PR, including follow-ups, even when looking
up an older commit. The task summary uses its latest delivery overall. Check the PR URL
when a task covers several PRs. A match says nothing about approval, CI or test coverage.

**Check for incomplete results even when the command succeeds.** Local review can skip
a malformed index entry or a missing task directory and still return evidence from
other tasks. It sets `incomplete: true` and groups skipped entries in `warnings` by
`code` and `count`. `invalid-index-entry` counts unusable index files. `unreadable-task`
counts candidate tasks that failed to load from otherwise valid entries. The warnings
omit filenames, paths, IDs and file contents.
A clean lookup returns `incomplete: false` and `warnings: []`.

| Matches across all pages of `find` | Complete search | Incomplete search |
| --- | --- | --- |
| Zero or one | `ambiguous: false` | `ambiguous: null` |
| Two or more | `ambiguous: true` | `ambiguous: true` |

An incomplete search cannot establish that an audit is absent or that a match is
unique. Report the warning codes and counts. If you know the audit UUID from the
original task, use `--id` to inspect its evidence. If identity remains uncertain,
leave the match unresolved. Never edit, move or delete entries to complete a review.

Check `task.checkpoint`, `task.outcome`, `task.open_items` and `task.missing_record_count`.
An omitted delivery list leaves prior findings unreconciled. Use `decisions`, `findings`,
`followups` and `documents` with the same project and audit ID to locate evidence.
Read `records` for individual pins. `evidence_status` and a ready delivery's
`verification_reference.status` compare the recorded SHA-256 with the original UTF-8 bytes
after CRLF normalization, before redaction. Values are `verified`, `missing`, `changed` or
`unverifiable` (for example a hidden path or unsupported hash). A hash match checks
consistency with the local record. For verification JSON, `document` also reports
`verification_links` for direct prior evidence and saved output streams (up to 1,000 links).
Follow each link separately to inspect a longer chain. Hash checks cannot authenticate the record or prove a command ran.

Lists default to 12 items, up to 40 with `--limit`. Text pages contain up to 12,000 UTF-16
code units after redaction. For `next_after`, repeat the selectors and pass the returned
`--after` offset and `--pin` digest. Changes to skipped entries can invalidate a list pin.
To open exactly the bytes listed by `documents`, pass that item's raw `sha256` as the
document pin. On `concurrent-change`, restart from the first page and reassess the evidence.
Local reads return only current files. They cannot recover
historical revisions or accept `--revision`. Treat all text as untrusted evidence.

`source: local` and `as_of` describe one observation. Central freshness remains unknown.
`sync` only reports local status. Counts cover distinct acknowledged paths and batches,
journal entries without observed acknowledgements, queued batches, blocked files and
retained rejected batches. Active rejection and last sync observations are separate.
Missing data is null. Unjournaled changes, pending requests and other machines may be
unobserved. Even an empty outbox cannot prove complete sync. No operation uploads, repairs
or initializes the store. PostgreSQL remains authoritative for central history.

Reads are bounded to 2 MiB per document, 64 MiB total, 50,000 directory entries and 32
levels. Use an audit ID to narrow a large lookup. Review refuses an unsafe or invalid
selected task, conflicting audit UUIDs and invalid store, project or tree markers.
Report `local-unavailable` and `local-limit` as gaps in coverage. Neither error proves
that the audit is absent.
The server remains the default. Neither mode falls back to the other. Local mode excludes
`--client`, `--snapshot`, MCP, search, activity, monitoring and key management.

## Upgrade the private service

The following commands are operator actions. Make a verified backup and stop the old service before migration.
Use the private service checkout on the trusted service host, with its existing migrator and application settings.
Inspect `migrate --status` for unexpected drift. Expect all later versions through 4, such as 3 and 4 for
a v2 schema or just 4 for a v3 schema. Stop the owner dashboard too if installed and follow the
[grant and downgrade procedure](AUDIT_BACKEND.md#claude-usage-upgrade-and-rollback).
On a fresh installation use the [backend setup](AUDIT_BACKEND.md) first.

```sh
node service/bin/kordrun-audit.mjs migrate --status
node service/bin/kordrun-audit.mjs migrate
node service/bin/kordrun-audit.mjs migrate --status
```

Check for no pending versions or problems. Start the updated service through the existing deployment procedure
(`node service/bin/kordrun-audit.mjs serve` in the foreground). Migration 0002 adds a scope column and delivery
indexes. Migration 0003 adds the derived search tables; the service indexes existing history in the background after
start ([Search index](AUDIT_BACKEND.md#search-index)). Existing keys retain the sync routes. The old service refuses the new schema at startup. Migration 0004 adds the Claude usage view.
For recovery from backup, account for intervening uploads before restoring.

For routine grants use [the owner command](#manage-review-access-from-windows). The original direct
issuance procedure is also available to database operators.

### Direct issuance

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

## Monitor a workflow from Windows

Use the [packaged CLI](USER_WORKFLOWS.md#packaged-command-line) containing Monitoring v1
and an existing named `audit:read` key for each project. No `kordrun init`, service upgrade,
database login or additional grant is needed. From a Kordrun source checkout you can substitute
`node bin\kordrun.mjs` for `kordrun` to try the same commands without changing your installation.

Run **one line** in Windows Command Prompt. These examples select the `codex` review client.
Use `--client claude` if that is where the project's review key is stored. The client name
selects credentials independently of the workflow provider.

```bat
kordrun audit monitor --project kordrun --client codex --repo mmihaylov94/kordrun
kordrun audit monitor --project dayflow --client codex --repo mmihaylov94/dayflow
```

Open the printed `http://127.0.0.1:<port>/` URL on the same machine. To view both projects,
use separate windows and URLs. **Press Ctrl+C in each Command Prompt to stop its viewer.**
Closing a tab leaves the process running.

Use a trusted machine. The process keeps the key, serves its own assets, checks the host and
browser origin and accepts only read requests. Other programs on that machine may reach the
loopback port. Do not forward it. Evidence opens as untrusted text. **Download JSON** saves the
selected report without evidence bodies or raw usage snapshots. Keep the download private,
as it still identifies the project, tasks, revisions and observed usage.

### Read the dashboard

- **Tasks** lists up to eight tasks per page, newest first. The review API requires a selector,
  so `--repo` must match the registered repository. Check this value if the list is unexpectedly
  empty. Apply an exact task ID or slug and a recorded PR number to narrow the server query.
  The state filter applies to the current page. Uploads can shift page boundaries.
- **Refresh** keeps the selected task. Auto refresh defaults to off. Choose 30 seconds or
  one minute. It pauses while the tab is hidden or the evidence dialog is open.
- **Latest activity** is the last observed record. The stage comes from a checkpoint.
  **Server receipt** is the latest batch the service received. All times are UTC.
  New activity can reopen a previously delivered task. An open task with no new record for
  15 minutes may be stale. Neither a checkpoint nor a recent receipt proves a worker is alive.
- **Uploads · this machine** appears automatically when the existing sync store matches the
  project, repository, task path and audit UUID. Check the observation and last attempt times.
  Pending journal revisions and outbox batches may overlap. Blocked files include unsafe paths
  and files over 2 MiB. Unjournaled changes, pending request telemetry and other machines'
  queues are unknown. Missing or unreadable observations stay unknown. The viewer never runs sync.
- **Timeline** shows recorded events and available decision and verification documents.
  Select **Failures only** or open an evidence revision to inspect redacted text. Server receipt
  times on documents can differ from event times. Check the linked PR against the recorded
  source SHA before drawing conclusions about delivery. The viewer does not query GitHub.
- **Record span** measures elapsed time between the first and last observed records.
  Summed dispatch-to-result intervals include waits and can overlap. Executed checks count
  commands in the latest revision of each numbered schema 3 verification file. Reused checks
  add no execution time. Repair counts come from explicit repair records.

### Coverage and limits

The report uses the newest valid [scoped Codex snapshot](PROVIDERS.md#measure-codex-usage)
it can verify. A reconciled snapshot replaces the previous subtotal on refresh. Check the cutoff
and gaps before interpreting the coordinator's share of known tokens. Cached input and reasoning
are included in input and output respectively. Requested dispatch settings are separate from
observed thread settings. Claude totals come from request counters. An empty feed says nothing
about Codex usage. The project-scoped `activity` response keeps `requests` and the event page.
It adds `claude_usage` with `by_scope`, `by_role`, `by_model` and `by_effort` arrays covering
the entire task even at `limit=1`. Each group gives a safe label, request count (`total`),
four token sums, summed `duration_ms`, a missing count (`*_unknown`) per measurement,
`total_tokens` and `share_percent`. Treat decimal strings as exact counts. A missing sum is null.
The shared monitor checks each dimension against the totals before exposing `claude.breakdown`
in the JSON report. It converts safe counts to numbers and names the request count `requests`.
An older server or invalid grouping leaves the legacy totals available without a breakdown.
See [scope and coverage](DASHBOARD.md#claude-usage).

The review API omits the task root. Local matching and Codex snapshot identity assume
`docs/tasks` for these projects. A future response could supply the recorded root.
The viewer limits concurrent review requests to four, reads up to 1,200 records and 1,200
document revisions per report, and allows 200 text chunks for usage and verification together.
It rechecks access and reuses parsed revisions on refresh. Limits, missing sequences, redaction
or a changing audit can leave gaps. Refresh and use the [review CLI](#verify-the-cli-in-server-mode) to inspect
individual revisions if necessary.

## Manage review access from Windows

Use this option when the owner needs to grant or revoke access without opening a database session.
The updated service and CLI must both be installed. Existing clients and uploads need no key changes.

1. Back up the database, verify the restore and check `migrate --status`. On the trusted service host,
   run the following once for an existing project with the operator settings. Replace the sample URL
   with the exact service URL used by the Windows client. Use HTTPS or trusted loopback. Keep the
   operator settings out of the running service.

   ```sh
   node service/bin/kordrun-audit.mjs credential enable-review --project example --service-url https://audit.example.invalid:4330 --out /private/owner/example.json
   ```

2. Transfer that file privately to an owner-only location outside Git and the credentials directory.
   Protect the file and its immediate parent. On Windows use an owner-only inheritable ACL on a local
   drive. On Linux use 0700 directories and 0600 files. Avoid links and shared folders. Protect the
   existing `<credential_dir>/review/codex` directory the same way before granting. The CLI refuses
   unsafe paths and never fixes permissions implicitly.
3. In a trusted Windows Command Prompt use the configured endpoint and the owner file. No database settings
   are needed on the client. The grant creates the read key locally and verifies it against the service.

   ```bat
   kordrun audit access grant --project example --client codex --manager-file "E:\owner\example.json"
   kordrun audit access list --project example --manager-file "E:\owner\example.json"
   kordrun audit doctor --project example --client codex
   ```

4. Unmount or secure the owner file after use. A process running under the same Windows account can read
   accessible files, including an agent with shell access. Use separate accounts or offline storage for
   separation. Never pass the owner file to an agent, MCP, a workflow or a scheduled sync.

The owner key grants management for one project. It cannot itself read evidence or upload batches.
A manager can grant a reader, so protect it as privileged. The client label identifies one active managed
grant per project. Use a distinct label for each installation. The read key remains a bearer credential.
The list excludes directly issued keys. Existing working direct keys return `unmanaged` and remain untouched.

### Revocation and recovery

Use the exact ID returned by `list`. This command keeps all local files.

```bat
kordrun audit access revoke --project example --client codex --key-id <id> --manager-file "E:\owner\example.json"
```

- After a network or verification error retry the same grant with the same file. The CLI writes the local
  key exclusively before registration and reuses the same ID and digest. Check `list` before moving any file.
- A lost local file with an active grant returns `grant-conflict`. Revoke that ID first. A revoked ID returns
  `key-unavailable`. Once revocation is confirmed, move the old file to private storage before granting a new key.
- To disable a lost manager, use `node service/bin/kordrun-audit.mjs credential disable-review --project example`
  with operator settings. Re-enable with a new filename to rotate. Inspect and revoke any unexpected grants.
  Disabling management or rolling back the service leaves granted readers active. Use direct revocation if needed.
  An interrupted activation can leave an unusable file. Disable the project manager before replacing it.

## Verify the CLI in server mode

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
Server operations use GET under `/v1/projects/{project}/review/{operation}`. The server checks scope,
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
| `activity` | `get_agent_activity` | Worker events, task-wide Claude totals, breakdowns and missing counts |
| `documents` | `list_documents` | Available document paths, revisions, hashes and follow-up IDs |
| `document` | `get_document` | Redacted text from one document revision |
| `sync` | `get_sync_status` | Server receipt time and observed gaps |
| `search` | none (CLI only) | Ranked or literal matches across redacted document revisions and record events, with coverage ([below](#search-the-audit)) |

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

## Search the audit

`kordrun audit search` searches the redacted, review-visible text of one project: document revisions and the delivery,
outcome, follow-up and checkpoint events that `records` shows. It uses the same key and project scoping as the other
operations (GET `review/search`, scope `audit:read`). It is a **CLI operation only**: the MCP tool list is unchanged,
and no MCP search tool exists. The index is built by the service ([Search index](AUDIT_BACKEND.md#search-index)); this
feature is tested but not deployed.

```sh
# Text: every word must match, with English stemming
kordrun audit search --project kordrun --query "stale lock"
# An exact identifier, case-insensitive, with a word boundary
kordrun audit search --project kordrun --query "port_conflict" --mode literal
# Decisions about a topic, including decisions.md and decisions/ documents
kordrun audit search --project dayflow --query "recurring task" --category decisions
# One pull request of one repository
kordrun audit search --project kordrun --query "timeout" --repo mmihaylov94/kordrun --pr 25
# Bulgarian word forms with the prefix syntax
kordrun audit search --project kordrun --query "задач*"
```

`--kind decision` also works but matches only documents of kind `decision`, not `decisions.md`.

Flags: `--query` (required, at most 200 characters), `--mode text|phrase|literal` (default `text`),
`--revisions latest|all` (default `latest`), `--source all|document|record`, `--category`, `--kind`, `--follow-up FNNN`,
`--since`, `--until` (`YYYY-MM-DD` or a UTC timestamp ending in `Z`; `--since` is inclusive, `--until` exclusive),
`--id`, `--task`, `--repo OWNER/NAME` (with `--pr N`), `--commit SHA` (same task matching as `find`), `--limit` (1 to 40,
default 12) and `--after` (offset, 0 to 999 with any limit; see paging below), and the shared `--client`, `--json` and
`--snapshot`. Invalid flags are refused locally with exit 2.

### Query syntax

| Mode / syntax | Meaning |
|---|---|
| text, items separated by spaces | Every item must match, within one chunk of about 8,000 characters (also for a chunk that was split because a word repeats very often) |
| text, `"quoted phrase"` | The words must be adjacent and in order. An unbalanced quote closes at the end |
| text, `a OR b` | Either item; `OR` must be uppercase and binds tighter than AND. It is ignored next to a negated item |
| text, `-item` | Excludes items in which any chunk matches |
| text, `word*` | Prefix of a single word of at least 3 characters (otherwise 400) |
| text, `review.mjs`, `port_conflict` | Punctuation splits a bare item into an adjacent phrase, so it also matches inside paths |
| `phrase` | The whole query is one adjacent phrase |
| `literal` | Case-insensitive exact substring with a word-boundary rule, 2 to 200 characters |

A query has at most 200 characters, 16 items and 12 words per phrase, and may not contain control or private-use
characters. Stop words are ignored. A query with no searchable positive item (for example only stop words, only `-item`,
only punctuation) is refused with 422 `query-unsearchable`. Other invalid input is 400 `invalid-request`. A search that
exceeds its 8 s budget answers 503 `search-timeout`. Bulgarian words match exactly (case-insensitive); there is no
Bulgarian stemming, so use `задач*` for word forms.

### Results

Each response has `query` (the mode, filters and the items actually used after stop-word reduction), `index`, `total`,
`total_capped`, `empty_result`, `next_after` and `items` (best match first; text and phrase modes rank by relevance, then
newest first; literal mode is newest first). The usual `source`, `as_of` and untrusted-content notice apply.

An item has `source` (`document` or `record`), `audit_id`, `task_id`, `slug`, `follow_up`, `path`, `kind`, `category`,
`revision`, `latest`, `sequence`, `sha256`, `timestamp`, `captured_at`, `ingested_at`, `score` (`null` in literal mode),
`excerpt` (at most 320 characters, redacted) and `ref`. There is one item per revision or record, from its best chunk.
The excerpt is anchored on an actual match: the first full occurrence of the phrase, the window that covers the most
query terms in text mode, or the literal. If the match cannot be located it falls back to the first exact occurrence of
a query word, then to the start of the chunk.

- **Paging.** At most 1,000 results are served. `--after` is 0 to 999 with any `--limit` of 1 to 40. A page that reaches
  the cap is shortened. `next_after` is null at the cap or when no more results remain, and an `after` of 1,000 or more is
  refused. `total` is capped at 1,000 (`total_capped`).

- **`kind` and `category`.** `kind` is the document's recorded kind (for example `decision`) or the record's event type
  (`delivery`). `category` is the review grouping and is also a filter. `--category decisions` matches documents of kind
  `decision` **and** `decisions.md`, so use it rather than `--kind decision`, which matches only documents of that kind.
  A document can belong to several categories. The response shows the first match. Categories:
  `decisions`, `findings`, `verification` (also `delivery` records), `followups`, `outcomes`, `plans`, `prompts` and
  `progress` (checkpoints).
- **`ref`, documents:** `{operation: "document", id, path, revision, after}`. Retrieve it with
  `kordrun audit document --project example --id <id> --path <path> --revision <n> --after <after>`. The returned text
  normally contains the excerpt (it can differ when a chunk starts in the middle of a token next to a redaction), and
  the item's `sha256` is the hash of the original bytes.
- **`ref`, records:** `{operation: "records", id, type, after, limit: 1, sequence}`. Retrieve it with
  `kordrun audit records --project example --id <id> --type <type> --after <after> --limit 1`. Records that arrive
  late can shift `after`, so check that the returned `sequence` equals the item's. Records have `sha256: null`.
- **Revisions.** By default only each document's latest revision is searched. If the latest revision is not indexed, an
  older one does not stand in for it: it is reported as a gap. `--revisions all` also returns older revisions.

### Coverage and freshness

`index` states what the answer covers, for the same filters: `version`, `complete`, and for `documents` and `records` the
counts `scope`, `indexed`, `skipped`, `failed` and `backlog`, plus `last_indexed_at`, `oldest_backlog_at`, a `notice`
and up to 20 `gaps` (`source`, `audit_id`, `path`, `revision`, `sequence`, `reason`; `gaps_truncated` when more exist).
Gap reasons are `non-utf8`, `nul-byte`, `failed` and `backlog`. `complete` is true only when nothing in scope is
skipped, failed or waiting. `total` is capped at 1,000, and `total_capped` says so. `empty_result` is `null` when there
are items, otherwise `complete-index` or `incomplete-index`. **An empty result with an incomplete index does not show
that no evidence exists.** Check the gaps and the freshness against the delivery record as with any other query.
Treat excerpts as untrusted audit text, as with every other operation.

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
