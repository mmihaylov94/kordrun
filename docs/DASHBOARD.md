# Owner dashboard

**Implementation only. Deployment awaits review.** Once enrolled, open the bookmarked HTTPS origin
to see **All projects**. Choose a project or apply filters, open a task, then open a revision.
Use **Back to activity** to return to the filtered list. Bookmark a task to revisit it directly.
The browser needs only private network access, trust in the server certificate and the dedicated
owner client certificate. Some browsers prompt for a certificate unless configured to select it
for this origin. There is no Kordrun client or repository selection.

![Activity across three synthetic projects](images/dashboard-activity.png)

## What the numbers mean

- The latest record by sequence determines recorded state. Rows sort by that record's UTC
  timestamp, newest first, then project key and audit UUID. Missing activity sorts last.
  A new record can reopen work. A server receipt measures upload time. A stale warning
  after 15 minutes on an open task is a prompt to investigate, never proof of a stalled worker.
  A published PR can still need review. Check GitHub for current review and CI status.
- Search exact task ID or slug and recorded PR number, including earlier deliveries.
  Project, UTC date range and recorded state constrain the count and rows together.
  A task matching multiple deliveries appears once. Dashboard search covers activity metadata.
  [Indexed evidence search](AUDIT_REVIEW.md#search-the-audit) stays in the project CLI.
- Each filtered snapshot holds up to 5,000 rows with the full match count. Narrow broad filters
  to reach older records. A page has 12 rows by default, at most 40. The service keeps up to
  eight paginated snapshots for five minutes each. Manual refresh and the optional 30 or 60 second timer request fresh
  data with the same filters and page, falling back to the last available page if the
  list shrinks. The timer pauses in hidden tabs and while reading evidence. Previous,
  Next and Back use frozen rows. Refresh if a cursor expires or the process restarts. The project inventory is limited to 1,000 projects.
- The report shows recorded elapsed span, independent of overlapping dispatch durations.
  Check durations are cumulative. The newest valid scoped Codex observation replaces earlier
  totals. Claude counters measure requests. Missing samples, unseen uploads and local queue
  sizes remain unknown. The [v1 coverage limits](AUDIT_REVIEW.md#coverage-and-limits) apply.
  Evidence is untrusted text. Redaction is best effort. Keep reports and downloads private.

![Stored task detail using synthetic data](images/dashboard-task.png)

![A redacted synthetic revision](images/dashboard-evidence.png)

## Claude usage

Open a task and choose a breakdown to see the largest consumers first. Sort the rows to
find, for example, which role has the most cache writes or the longest summed request duration.
The four breakdowns describe the same requests. Adding across breakdowns would count them again.

- **Scope** separates coordinator, workers, compaction and unattributed requests. **Role**
  splits workers into recognized roles and unknown workers. A shared runtime can support
  one consistent role without identifying which resume consumed a request.
  [Attribution rules](AGENT_AUDIT.md#agent-execution-and-token-audit) describe the session evidence.
- **Model and effort** use observations on the request. Configured defaults, dispatch requests
  and stop-hook settings never fill gaps. Unrecognized or unsafe labels become unknown.
  The 64 recognized models with the most measured tokens appear individually.
  Other recognized models share the **Other models** row.
- **Tokens** add input, output, cache read and cache write once. The known subtotal omits
  missing values. A measured zero counts as data. A missing token counter makes the complete
  total unknown. Shares use the complete positive task total, including compaction and
  unattributed usage. Missing duration alone leaves shares available. Summed request durations
  can overlap and exceed elapsed time.
- **Coverage** describes stored data only. No requests means usage is unavailable. The report
  cannot count events that never arrived. Download JSON for exact missing counts and the same
  [task-wide groups](AUDIT_REVIEW.md#coverage-and-limits). Older servers can supply totals alone.
  Codex observations remain separate.

The synthetic task below has 100 tokens. Workers account for 65, including 10 with
unknown role. The coordinator used 20, compaction used 5 and 10 remain unattributed.

![Claude usage on desktop](images/dashboard-usage-desktop.png)

[View the same task on mobile](images/dashboard-usage-mobile.png)

## Reproduce the synthetic checks

Use a development checkout with Node 22+, OpenSSL, PostgreSQL server binaries and the private
package dependencies. Set `KORDRUN_TEST_PG_BIN` to the server binary directory and
`KORDRUN_TEST_PG=require`. Run `node --test tests/dashboard.test.mjs`. The suite always
creates a disposable loopback cluster and a temporary certificate authority.

For the optional browser run, make Playwright Core (1.60 or later) available to Node via
`NODE_PATH` with its matching Chromium installed. Run `node tests/browser/dashboard.mjs`.
Screenshots go to `dist/dashboard/`. The test uses a fresh browser context with a disposable
owner certificate and skips server trust validation only in that isolated context. The HTTPS
tests verify the server certificate. No ingestion process is needed.

## Placement and operator choices

| Location | Responsibility |
| --- | --- |
| Lenovo | Existing PostgreSQL and one long-running Node process serving both the UI and read-only HTTPS API. No local project checkout, collector, indexer or ingestion process is needed to read stored history. |
| Windows or WSL | Existing workflows, collectors and local sync stores stay where they run. The existing ingestion API can stay separate. New uploads need both the sender and that API to be available. |
| Owner device | A trusted browser with a dedicated client certificate. Keep the private key in its protected certificate store. |

Before installation choose the server OS and supervisor, deployment and secret directories,
private network route and firewall rules, DNS name, listener address and port, certificate
issuer, renewal procedure and PostgreSQL connection settings. Confirm backups and a restore
procedure with the database operator. [Migration 0004](AUDIT_BACKEND.md#claude-usage-upgrade-and-rollback) reads history in place
without changing retention. Its operator explicitly authorizes **every current and future project**
in this database. Do not deploy it for a narrower audience.

## One-time deployment after approval

1. **Prepare the host.** Use a dedicated unprivileged OS account with read access to a reviewed,
   versioned source distribution and its own private settings directory. Keep the previous
   version for rollback. Extract the [verified server archive](RELEASE.md#prepare-the-server) into a fresh
   directory, keeping `service/` and `tools/` together. No Git metadata or development credentials are
   needed. With Node.js 22+ and npm, run `npm ci --ignore-scripts --prefix service` from the
   distribution root. Make code and settings read-only to the process. Keep ingestion credentials,
   audit client files and migration tools' settings inaccessible to this account.

2. **Provision a database reader.** Use an audit schema migrated through 0004.
   In an administrative psql session connected to the intended database, choose a fresh role
   name. The following example uses `dashboard_reader`. Set its random password interactively
   and save it in the server's private password file. Restrict PostgreSQL connection policy
   to this login, database and host. Never supply passwords in arguments, URLs or SQL scripts.

   ```sql
   CREATE ROLE dashboard_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
     NOINHERIT NOREPLICATION NOBYPASSRLS;
   \password dashboard_reader
   ALTER ROLE dashboard_reader SET default_transaction_read_only = on;
   GRANT CONNECT ON DATABASE :"DBNAME" TO dashboard_reader;
   ```

   As the schema owner, make a private working copy of
   [dashboard-grants.sql](../service/dashboard-grants.sql). Replace every `{{schema}}` and
   `{{dashboard_role}}` with the actual double-quoted SQL identifiers, for example
   `"kordrun_audit"` and `"dashboard_reader"`. Inspect and run it in one transaction
   using `psql -X -v ON_ERROR_STOP=1 -1 -f <rendered-file>` on that database.
   It grants schema usage and [column-level SELECT](https://www.postgresql.org/docs/18/sql-grant.html).
   Give this login no memberships, schema creation, function execution in the audit schema,
   credential tables, raw request column, grants to delegate, or write privileges.
   Check inherited PUBLIC grants, including CREATE on public in older installations.
   Startup refuses excessive or incomplete privileges. Investigate refusals with the DBA.
   Never substitute the application or migrator account. The process must be trusted with
   source evidence for redaction. Restrict login access accordingly.

3. **Enroll HTTPS identities.** Use a dedicated private origin with a server certificate
   whose SAN covers the chosen name. Install its chain of trust on the owner device. Have
   the chosen client CA issue a client-auth certificate only for this owner device. Enroll
   its key and certificate through the OS/browser's secure procedure. On the server store
   the client CA trust chain and the approved leaf's SHA-256 fingerprint, verified through a
   trusted channel. `openssl x509 -in <owner-public-cert.pem> -noout -fingerprint -sha256`
   displays it. Save only the colon-separated hex bytes after the equals sign in the pin file.
   The server uses [mutual TLS](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlscreateserveroptions-secureconnectionlistener)
   and rechecks the approved leaf on every request. Keep TLS end-to-end to Node. Forwarded
   identity headers and API bearer credentials cannot authenticate. Restrict the firewall to
   the owner's private route. Never forward the port publicly.

4. **Create a separate settings file** outside Git with the following shape. Replace every
   placeholder and the example numeric ports. Use absolute native paths (escape Windows
   backslashes in JSON). The database fields named `app_*` here select **only the new reader**.
   Use the existing schema name. Omit `ca_file` if system trust covers PostgreSQL. The
   database connection defaults to `verify-full`. Unencrypted database traffic is accepted
   only with explicit `disable` on 127.0.0.1 or ::1. The dashboard defaults to loopback.
   Choose a specific private interface IP for direct access or keep loopback behind private
   TCP forwarding that preserves TLS. Wildcards and public IP listeners are refused.

   ```json
   {
     "schema_version": 1,
     "database": {
       "host": "<database-name-in-certificate>", "port": 5432,
       "name": "<existing-database>", "schema": "<audit-schema>",
       "sslmode": "verify-full", "ca_file": "<database-CA-file>",
       "app_user": "dashboard_reader", "app_password_file": "<reader-password-file>"
     },
     "service": {
       "listen_host": "<private-IP>", "listen_port": 8443,
       "tls_cert_file": "<server-chain-PEM>", "tls_key_file": "<server-private-key-PEM>"
     }
   }
   ```

   Protect the directory and all files with restrictive ACLs. Use regular files outside Git,
   private directory mode 0700 and secret files mode 0600 on POSIX. The pin, unencrypted PEM
   server key and password files must each fit in 4 KiB. No secret values go in environment
   variables. Set these five variables in the supervisor's private configuration.

   | Variable | Required value |
   | --- | --- |
   | `KORDRUN_DASHBOARD_SETTINGS` | Absolute path to the dedicated JSON file |
   | `KORDRUN_DASHBOARD_SCOPE` | `all-projects` |
   | `KORDRUN_DASHBOARD_ORIGIN` | Canonical `https://<private-name>[:port]`, no trailing slash, omit default port |
   | `KORDRUN_DASHBOARD_CLIENT_CA` | Absolute path to the client CA PEM |
   | `KORDRUN_DASHBOARD_OWNER_PIN` | Absolute path to the approved fingerprint file |

5. **Start and validate.** Use the distribution root as working directory and
   `node service/bin/kordrun-dashboard.mjs` as the foreground command. Configure one instance,
   startup on boot, restart with backoff and graceful stop. Disable request, query, header and
   response logging, TLS key logging and crash dumps. Monitor process exit and authenticated
   HTTPS availability. Bookmark the origin. Verify the owner sees expected projects, a task
   and a known redacted revision. Verify a fresh unenrolled browser cannot read even a direct
   download. Check history during a planned ingestion outage without interrupting active workflows.
   Confirm restart after reboot. Missing uploads require checking the sender and ingestion
   separately. Database failure requires restoring connectivity, then refreshing.

## Revoke, upgrade or roll back

- Remove the pin file to deny subsequent requests on existing and new connections. Stop the
  service and revoke the client certificate with its issuer if compromised. Remove it from the
  browser. Existing downloads and displayed data require separate cleanup. For rotation,
  enroll the new certificate, replace the pin atomically and retest old and new access.
  Restart for trust chain, server key or settings changes.
- For a schema change, follow the [coordinated upgrade and rollback](AUDIT_BACKEND.md#claude-usage-upgrade-and-rollback)
  first. Older dashboard versions refuse unexpected grants.
- For a dashboard-only upgrade, stage a fresh distribution, review grants, stop the old instance, switch
  the supervisor to the new version and repeat acceptance. On failure restore the previous
  version and compatible settings. Keep revoked identities disabled.
- For removal, stop and disable only this dashboard unit, close its firewall rule and remove
  its DNS entry if dedicated. As DBA, run `ALTER ROLE dashboard_reader NOLOGIN;`, terminate
  any remaining sessions for this dedicated role and confirm it owns no objects. As the
  original grantor, revoke SELECT on each listed column using the grant file with
  `GRANT SELECT` changed to `REVOKE SELECT`, `GRANT USAGE` to `REVOKE USAGE` and
  `TO "dashboard_reader"` to `FROM "dashboard_reader"`. Revoke CONNECT on the target
  database, then drop the dedicated role. Remove the service files and private material
  according to the host's policy. Leave audit tables, backups, ingestion, agent grants and
  workflow clients intact. Recheck existing project-scoped review.
