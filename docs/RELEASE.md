# Private client and server bundles

Use a reviewed Kordrun revision with Git, Node.js 22+ and npm. From its root in
Windows CMD, run

```bat
git status --short
npm run release:bundle
```

The build reads one Git index snapshot and refuses unstaged changes to tracked files.
Review staged changes before building. Untracked files are excluded. Use a clean checkout of the intended commit to
reproduce CI. The command uses offline npm packing with scripts disabled.
It starts no provider, collector, server or migration.

The JSON result gives the manifest path and `bundle_hash`. Keep the complete
`dist\bundle-HASH` directory together for verification. It contains

- `manifest.json`, the version 1 description of both archives
- The private npm client tarball and its existing `.tgz.json` sidecar
- The private server tarball with `package/service/` and `package/tools/`

For offline transfer, keep the manifest and both archives together. The verifier
checks the client sidecar when present. Local builds require it.

`npm run pack:local` still produces a development snapshot. The standalone
[`npm run release:pack`](USER_WORKFLOWS.md#packaged-command-line) retains its JSON,
sidecar, client `release_hash` and rollback behavior.

## Verify offline

Obtain the expected 64-character bundle hash independently from the reviewed build
or the matching source commit's CI log. Use a trusted verifier from that revision.
The following CMD example uses the build checkout. Replace the sample path and
hash with your values.

```bat
set "EXPECTED=FULL_BUNDLE_HASH"
set "BUNDLE=C:\transfer\bundle-%EXPECTED%"
node scripts\release-bundle.mjs verify "%BUNDLE%\manifest.json" --expect "%EXPECTED%"
```

With a trusted copy of the corresponding client already installed globally,
you can verify outside Git. Run these commands in CMD with the same variables.

```bat
for /f "delims=" %D in ('npm root -g') do set "NPMROOT=%D"
node "%NPMROOT%\kordrun\scripts\release-bundle.mjs" verify "%BUNDLE%\manifest.json" --expect "%EXPECTED%"
```

Use `%%D` in a batch file. Stop on any nonzero exit. Never execute a verifier
from a download you have yet to authenticate. There is no signature or online
lookup. A hash from the same untrusted directory cannot establish origin.

Each manifest entry records a relative file name, byte size and SHA-256 for
that particular archive. Compression and tar metadata can differ across platforms.
The canonical bundle hash covers both components' normalized file content, including
the embedded runtime. A server-only change changes the bundle hash even if the
client release, plugin and collector are identical. Verification recomputes the
identities and checks both archives before you separate them for use.

## Install the client

After verification, substitute the manifest's `client.file` and `client.release_hash`.
The private client needs Node.js and npm. Workflow projects use Git. GitHub delivery
also needs authenticated `gh`. Install on the client machine from the local file.

```bat
set "CLIENT=CLIENT_FILENAME.tgz"
npm install -g --offline --ignore-scripts --no-audit --no-fund "%BUNDLE%\%CLIENT%"
kordrun verify --release-hash CLIENT_RELEASE_HASH
```

Choose either provider or run both blocks. For [Codex](PROVIDERS.md), run

```bat
kordrun codex setup
kordrun codex status --json
kordrun codex doctor --json
```

For [Claude](USER_WORKFLOWS.md#packaged-command-line) without a collector, run

```bat
kordrun init --no-collector --tarball "%BUNDLE%\%CLIENT%"
kordrun status
```

Use `kordrun codex remove` for Codex and `kordrun remove` for the Claude
installation. Each leaves the other provider in place. The optional collector
requires a separate decision at Claude setup on a supported platform.
Telemetry and Codex usage measurement remain opt-in.

## Prepare the server

Use a fresh, empty destination and a tar tool that supports gzip. Substitute
`server.file` from the verified manifest. In Windows CMD, run

```bat
mkdir C:\KordrunServer\version1
tar -xzf "%BUNDLE%\SERVER_FILENAME.tgz" -C C:\KordrunServer\version1
cd /d C:\KordrunServer\version1\package
npm ci --ignore-scripts --prefix service
```

Keep `service` and `tools` side by side. The archive includes the private service
package and lockfile. Installing pinned `pg` and its transitive dependencies needs
a populated npm cache or access to the configured registry. No `node_modules`
directory is bundled. Running the services requires a separately provisioned
PostgreSQL database, network access and private settings outside this tree.

- Follow the [audit backend guide](AUDIT_BACKEND.md) for role provisioning,
  migrations and credentials. The operator entry point is
  `node service\bin\kordrun-audit.mjs`. Its `migrate --status` command requires
  configured database access. Authorize schema changes separately. Run ingestion
  with its own application role and settings.
- Follow the [dashboard guide](DASHBOARD.md) for `service\dashboard-grants.sql`,
  the dedicated read-only login, private HTTPS endpoint and owner certificate.
  Run `node service\bin\kordrun-dashboard.mjs` as a separate OS identity with
  dashboard settings only. Keep ingestion and migration secrets inaccessible.

The archive provides code and runtime assets. It does not configure a database,
issue credentials, register services or deploy either process.
