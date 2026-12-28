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

## Prepare a GitHub Release

Use **Actions → Prepare Kordrun release → Run workflow** on `main` in
`mmihaylov94/kordrun` after the workflow has merged. Enter a tag such as
`v0.4.0-rc.1` and leave **mode** at **preview**. Check the run summary.
This read-only preview shows the notes and checksums. No package is available
from CI artifacts. The summary and logs are public.

Use lowercase `v` and SemVer major, minor and patch numbers. Optional dot-separated
prerelease identifiers use ASCII letters, digits and hyphens. Numeric identifiers
cannot have leading zeros. Examples include `v1.0.0`, `v0.4.0-alpha.1` and
`v0.4.0-beta.1`. Build metadata such as `+build` is refused. The tag is limited to
128 characters and cannot end in the Git-reserved `.lock` suffix. It labels the release only. Internal package versions, update and
rollback still use their content identities. The workflow never bumps a version,
commits or publishes to npm.

To prepare a draft later, start a **new** run on `main` and deliberately select
**draft** for the same tag. Each dispatch pins its own SHA and runs the
[Linux and Windows gates](CI.md#manual-release-checks) once. A PR head cannot
stand in for its squash commit. If main advanced since preview, preview again
before proceeding. The run URL changes between runs, so notes and checksums
can change too.

The workflow rebuilds one bundle, verifies a copy of the exact bytes offline
against the agreed CI identity and attaches only these six files.

| Download | Purpose |
| --- | --- |
| `kordrun-<client-version>.tgz` | Private npm client |
| The client filename followed by `.json` | Existing client sidecar |
| `kordrun-server-<hash12>.tgz` | Separate server |
| `manifest.json` | Original bundle manifest |
| `RELEASE_NOTES.md` | Generated notes |
| `SHA256SUMS` | SHA-256 for each of the other five files |

### Notes and local preview

Hosted notes start after the most recently published reachable release by
publication time, including prereleases. The workflow resolves tags to commits
in the full checkout. Missing published tags or no reachable published base stop
the run. With no published releases, the first notes cover all reachable commits.
For each commit in the release range, the workflow asks GitHub which PR introduced
it. It lists merged PRs targeting main once each, in commit order, and links
the commit itself when no eligible PR is associated with it.
The generator omits PR bodies, substitutes a link for unavailable metadata and
withholds titles outside a conservative character and credential filter.
It highlights changed server migrations and dashboard grants. Check the text
manually for sensitive content and any additional upgrade requirements.

For a network-free approximation, use Windows CMD in a clean, full checkout of
the intended revision. Replace `FULL_BUNDLE_HASH` with the reviewed hash.
Local mode uses the nearest matching local tag as a proxy for publication and
squash subjects for PR number hints. It has no hosted run URL or PR titles.
It prints the notes and checksums and cannot write to GitHub.

```bat
git rev-parse HEAD
npm run release:bundle
set "EXPECTED=FULL_BUNDLE_HASH"
node scripts\release-automation.mjs local v0.4.0-rc.1 "%EXPECTED%"
```

### Interrupted draft

A new draft starts with **INCOMPLETE** in its name and a warning in the body.
The workflow removes the warning only after downloading and comparing all six
assets. If a request fails, inspect the draft and run summary before acting.

- For an interruption, use **Re-run failed jobs** on the **original run** while
  main still points at the same commit. The run ID, tag, SHA, notes and checksum
  digest must match. Only the release body treats CRLF and LF as equivalent.
  All other edits, including whitespace changes, cause a conflict.
- If the original run marker appears on a release with a changed or missing tag,
  or multiple releases match the tag or run, the retry stops before writing.
  Compare the releases with the original run summary and ask the owner to resolve
  the conflict. The workflow never retags a release or creates a replacement
  in these cases.
- After an interrupted upload, the retry downloads and compares existing files
  byte for byte, including `RELEASE_NOTES.md`. It uploads only missing files and
  finalizes the same draft with the original tag, commit and prerelease flag.
- If GitHub applied the final update but the response was lost, the retry
  verifies the complete draft and all six files without writing anything.
- Stop on an unexpected file, empty `starter` upload, altered bytes, changed
  metadata, duplicate draft, different run or existing tag. Never publish an
  incomplete draft. An owner can inspect and discard a confirmed obsolete
  unpublished draft before a fresh preview and draft run. Leave any published
  release or tag alone and choose a new version. Automation never deletes assets.
- Same-version runs serialize. GitHub cannot atomically lock main, tags and the
  draft together. The workflow checks the refs before every write. Avoid concurrent
  edits, tagging or publication and check the target again after the run.

### Owner checklist before publishing

1. Confirm the draft run succeeded for the intended main SHA, both gates passed,
   the name is the exact version, the prerelease flag is correct and no warning
   remains. Confirm no one has created the tag since the run.
2. Check the six filenames, notes, linked PRs, migrations, licensing and both
   archive inventories for public distribution. A public release exposes the
   client, server and sidecar, including packaged source. GitHub also provides
   its own source downloads for tags.
3. Download all six into an empty directory. Compare the digest of `SHA256SUMS`
   with the draft run summary and the other five files with that list. From CMD
   in that directory, run the following, then perform [offline verification](#verify-offline)
   with the independent CI bundle hash.

   ```bat
   type SHA256SUMS
   for %F in (SHA256SUMS *.tgz *.json RELEASE_NOTES.md) do @certutil -hashfile "%F" SHA256
   ```

4. Only the owner should select **Publish release** in GitHub after approval.
   The [draft request](https://docs.github.com/en/rest/releases/releases#create-a-release)
   reserves no Git ref. For a new tag, expect GitHub to create the public tag at
   publication using the pinned SHA. An independently created tag can already be
   visible and overrides the target. Stop on any conflict. Verify the resulting
   ref and downloads after publication. See [GitHub release management](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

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

## Manage an offline client

Use **Node.js 22+**, npm and a user-writable global prefix. Run the following in
Windows CMD outside a checkout. Keep a second, trusted copy of a client that
supports `client recover`. This is also the bootstrap for an older installation.
Use separate prefixes and homes inside WSL. Do not share installations across OSes.

### Establish trust and bootstrap

Obtain the expected **bundle hash** independently from the reviewed build.
To install the bootstrap itself you also need an independently authenticated
client tarball, for example a copy from a trusted local build with its exact
file SHA-256 delivered separately. Compare the output of `certutil` with that
trusted digest before running npm. Stop on any mismatch. Never use a checksum
downloaded beside the archive as the trust anchor.

```bat
set "BOOT=%LOCALAPPDATA%\KordrunBootstrap"
set "TRUSTED=C:\trusted\kordrun-bootstrap.tgz"
certutil -hashfile "%TRUSTED%" SHA256
```

Only after the comparison succeeds, install in a new, empty bootstrap prefix.
Keep it off PATH. Set the other variables to the transfer directory, the
independently trusted 64-character bundle hash and your global npm prefix.

```bat
npm install -g --prefix "%BOOT%" --offline --ignore-scripts --no-audit --no-fund "%TRUSTED%"
set "BUNDLE=C:\transfer\release"
set "EXPECTED=FULL_BUNDLE_HASH"
for /f "delims=" %D in ('npm prefix -g') do set "PREFIX=%D"
"%BOOT%\kordrun.cmd" --help
```

For a **fresh** installation only, verify the entire bundle before separating
the client archive. Substitute the verified manifest's client filename. Keep
the verified files in a private directory under your control until npm finishes.
Install only into an unused Kordrun slot. On an existing machine skip this block.

```bat
node "%BOOT%\node_modules\kordrun\scripts\release-bundle.mjs" verify "%BUNDLE%\manifest.json" --expect "%EXPECTED%"
```

Stop on failure. After successful verification install the package and check command resolution.

```bat
set "CLIENT=CLIENT_FILENAME.tgz"
npm install -g --prefix "%PREFIX%" --offline --ignore-scripts --no-audit --no-fund "%BUNDLE%\%CLIENT%"
where kordrun
```

Stop if `where kordrun` resolves another installation first. If the installed
release predates `client`, run both commands through `"%BOOT%\kordrun.cmd"`
with `--prefix "%PREFIX%"`.

```bat
kordrun client plan --providers both --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
kordrun client apply --providers both --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
```

Use `codex`, `claude` or `both` in both commands. The collector defaults to off.
Add `--collector` to both commands only when setting up Claude with a collector
on Windows or systemd-enabled WSL2. Its initial options include `--task-name`
and `--port`. Telemetry settings, usage capture, project registration and central
access are separate decisions. The plan reads managed files and uses temporary
verification directories. It does not activate anything.

### Upgrade an existing machine

Keep the original user environment, including any `KORDRUN_HOME`, `CODEX_HOME`,
`CLAUDE_CONFIG_DIR` and audit or collector overrides. Stop provider work first.
If you originally passed `--home`, set `KORDRUN_HOME` to the Claude management
directory and `CODEX_HOME` to the Codex user home’s `.codex` directory. Keep both
values for recovery. Use the separate trusted bootstrap for the first upgrade of an older CLI.
If the current tarball was never retained or is missing, supply its verified
copy and independent **release hash** as below. Omit the two previous-package
options when the matching archive is available locally.

```bat
set "OLD=C:\trusted\current-client.tgz"
set "OLDHASH=CURRENT_CLIENT_RELEASE_HASH"
"%BOOT%\kordrun.cmd" client plan --prefix "%PREFIX%" --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%" --previous-tarball "%OLD%" --previous-release-hash "%OLDHASH%"
"%BOOT%\kordrun.cmd" client apply --prefix "%PREFIX%" --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%" --previous-tarball "%OLD%" --previous-release-hash "%OLDHASH%"
```

For an older Codex snapshot without recorded provenance, add `--confirm-codex`
only after confirming it came from that installed package. A source installation
must be managed separately. An unexpected version, changed file, corrupt archive
or unfinished provider operation requires inspection and repair first. Use the
independent commands for provider setup or removal. With no active providers,
choose explicitly as in first setup.

For subsequent upgrades, point the variables at the new release. Plan is
optional. Apply rechecks the installation under locks and preserves the active
provider and collector choices.

```bat
kordrun client plan --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%" --json
kordrun client apply --bundle "%BUNDLE%\manifest.json" --bundle-hash "%EXPECTED%"
kordrun client status
kordrun client doctor --json
```

For a client-only transfer use the independently trusted **release hash** instead.
This path verifies the client only. For a first client-only bootstrap authenticate
the exact npm archive separately as above, then include `--providers` on first apply.

```bat
set "FILE=C:\transfer\client.tgz"
set "HASH=CLIENT_RELEASE_HASH"
kordrun client plan --tarball "%FILE%" --release-hash "%HASH%"
kordrun client apply --tarball "%FILE%" --release-hash "%HASH%"
```

A different server alone does not reinstall the client. Public tags do not
select rollback versions. Keep the intended prefix first on PATH and check
`where kordrun` in a fresh shell. The switch preserves the npm launcher and
checks the installed command in a new process. Standard npm global layouts
with an original CMD launcher on Windows or npm symlink on Linux are supported.
Linked package directories, custom launchers and read-only prefixes are unsupported.
Do not run npm or another installer against the prefix during a switch.

### Diagnose a lock refusal

Inspect `refusals[].lock` in saved JSON. Lock conflicts retain `kordrun-locked`.
Home filesystem failures retain their command-specific reason. A missing object
or `null` field means that fact is unavailable. Use `--json` on your next safe retry.

For example, an interrupted `client recover` can report exit 6 and
`details.recovery: "cli"` in either case below. The phase tells you how far the
switch progressed. The failing lock can belong to a different component.
These are selected fields from two possible refusals.

```jsonl
{"component":"state","reason":"kordrun-locked","lock":{"scope":"codex-install","operation":"client-recover","stage":"exclusive-create","verdict":null,"code":"EPERM","publication":1,"open_attempts":3}}
{"component":"state","reason":"kordrun-locked","lock":{"scope":"codex-install","operation":"client-recover","stage":"owner-check","verdict":"live","reason":"owner-alive","code":null}}
```

| Observed fields in `lock` | Safe next action |
| --- | --- |
| `stage: owner-check`, `verdict: live` | Wait for the active installation to finish. The Windows check also protects a process whose start falls within the five-second tolerance. This verdict alone cannot prove PID reuse or forward progress. |
| `verdict: unverifiable`, `reason: process-table-unavailable` | Check whether the owner can be inspected and whether another environment is using the installation. Retry once you can account for the holder. A deferred lookup instead reports `unverified` and `lookup-deferred`. |
| `stage: exclusive-create`, `code: EPERM`, `open_attempts: 3` | Windows denied all three opens. Check directory access and open handles, then retry. The code alone cannot identify the cause or establish that a competing installer exists. |
| `stage: recovery-guard`, `guard_verdict: live`, `blocked: true` | Wait for the other recovery to finish. For an invalid or unverifiable guard, check for interrupted work before retrying. Escalate persistent conflicts to the operator. |
| `unconfirmed: true` | The fallback publication could not be confirmed. Let the publishing process exit and retry through the same command or trusted recovery procedure. |

Leave lock files, guards and journals intact. For a pending client switch, follow
[Rollback and recovery](#rollback-and-recovery). Avoid starting another update.

- `scope` identifies the CLI prefix (`cli-prefix`), Codex skills (`codex-install`)
  or management directory (`management-home`). `operation` identifies the caller.
  The home lock uses separate process-space and takeover checks. Home I/O
  failures retain the command's existing error reason. A home process check
  that returns EPERM reports `process-denied` and keeps the owner protected.
  It supplies no filesystem code.
- `stage` identifies the failed step. `code` is an allowlisted filesystem code.
  `link_code` describes a link failure that led to fallback. `verdict` and
  `owner_reason` describe the owner when known. Guard observations use
  `guard_stage`, `guard_verdict` and `guard_reason`.
- `publication` counts primary publication rounds starting at one, including
  polls and a fresh publication after stale recovery. `open_attempts` counts
  exclusive opens including the first within the reported publication or guard.
  `waited_ms` is elapsed acquisition time in milliseconds, including earlier
  rounds. `displacement_retries` excludes the first rename. Its separate
  `displacement_waited_ms` applies to that displacement.
- `recovery_attempted` refers to stale lock recovery during acquisition.
  `blocked` and `unconfirmed` describe recovery or confirmation problems.
  None of these fields authorizes a takeover.

### Rollback and recovery

The client keeps the current archive and up to two previous releases in the
management home. Choose one rollback command. For a specific target use the
content version listed by `client status`.

```bat
kordrun client rollback
kordrun client rollback --to RETAINED_CONTENT_VERSION
```

Recovery **finishes the requested switch**. Exit 6 means a journal remains.
Keep the prefix, provider locations, retained packages and journal intact.
Correct the reported problem, then run

```bat
kordrun client recover
kordrun client doctor --json
```

If the CLI is unavailable between directory renames or the selected release
predates these commands, use the separate trusted bootstrap in the original
environment. Restore the original variable values in a new CMD window.

```bat
"%BOOT%\kordrun.cmd" client recover --prefix "%PREFIX%"
"%BOOT%\kordrun.cmd" client doctor --prefix "%PREFIX%" --json
kordrun version --json
```

If cleanup was interrupted after verification, an inactive `kordrun.old-UUID`
folder may remain beside the package. Inspect it before manual cleanup. Keep
the retained archives in the management home for rollback.

After a switch, restart Codex, Claude and their editors as applicable. Check
skill discovery in fresh sessions. File checks cannot establish live provider
discovery or remote audit-service compatibility. An enabled collector can
restart briefly and lose events sent during that window. Local client management
does not require the audit service or change the pending sync queue.

## Install individual components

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
