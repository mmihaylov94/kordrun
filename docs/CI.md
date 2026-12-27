# Kordrun CI

The workflow runs on PRs targeting main when opened, reopened or updated with a new source commit.
Description and readiness changes do not trigger it. A manual dispatch supports initial repository
verification. Pull requests check their source head; manual dispatch checks the selected revision.

Linux and Windows use Node 22 and run the inherited tooling tests, template validation and local
archive/install tests. No Android build, Claude request, registry publishing, real scheduled task
or live collector installation runs. The required contexts are `Workflow tooling checks (Linux)`
and `Workflow tooling checks (Windows)`.

## Manual release checks

The [release workflow](RELEASE.md#prepare-a-github-release) runs only on manual
dispatch for this repository on main. It calls `workflow-tools.yml` at the
same revision once. Ordinary PR and manual tooling checks remain read-only.
Each checkout checks HEAD against the selected commit. Every Windows shard
records the SHA and run ID. The aggregate requires both to match and exports
the agreed hash only after checking shard 4 and exact coverage. Rerunning
failed jobs within a run can retain successful evidence for that same SHA.

The caller requires a successful workflow, both final step outcomes, matching
source and run IDs and equal bundle hashes. Preview and draft each rebuild
in their own job, without credentials in npm commands. Both can read PR titles.
Only the explicitly selected draft job has `contents: write`. Its GitHub token
is supplied to the API step, never persisted by checkout. No release assets
are passed through public artifacts. The caller serializes runs by tag and
the reusable checks use a separate concurrency group.

This manual workflow is inapplicable to PR readiness. Keep the existing
`job:windows` decision for the tooling workflow.

## Test order

`npm run check` validates the definitions and Windows shard assignment, then calls
`node scripts/test-shards.mjs run-ordered` on the same explicit file list as `npm test`.
A file opts into the first group with exactly `// @structural` on its first line.
Reserve this marker for quick, deterministic checks. The audit invariants compare the built
plugin with the installer tests' independent inventory and check collector identity and task
paths. The configuration contract tests check the public interface and schema.

Run these checks alone with `node --test tests/audit-invariants.test.mjs tests/config-contract.test.mjs`.
Keep other focused checks selected by impact and behavior.

The full check starts the remaining files only after the first group succeeds. Each group
has its own Node summary, and each listed file runs once on success. A failed first group
fails the command and lists the files left unrun. Report that gap. After repairs or an
interruption, a new check starts from the beginning. No group result is cached.

With nonempty `NODE_OPTIONS`, the runner uses a single invocation from the outset so a
second process cannot overwrite a reporter destination. `npm test` still runs the entire
list together. Run the full check outside a Node test worker. The ordered runner rejects
`NODE_TEST_CONTEXT` because Node can skip a nested test run and exit successfully.
Windows CI still uses four shards and checks their combined coverage.

### Local Windows checks

The Windows `workflow-checks` pre-commit command uses `npm run check:local`. It runs
the same definition validation and full shard assignment checks as `npm run check`.
It then runs all structural files and a fixed set of fast tests for configuration,
audit, locks, permissions and the runner. The selection in `scripts/test-shards.mjs`
must belong to the full inventory. It prints its scope and fails on a missing entry.
Run and record additional focused tests for the changes, including relevant integration
cases. The file-link integration suites in `tests/audit-review.test.mjs` and
`tools/workflow/agent-audit.test.mjs` run in full CI on hosts with link support.
Keep focused evidence separate from a complete test result.

Linux still uses `npm run check`. On either platform that command runs the complete list.
The local selection cannot satisfy a hosted check. Require Linux, every Windows shard and
the aggregate on the exact PR head before marking a PR ready. A timeout, interruption or
failure remains a failed gate. Record a fresh result after correcting the cause.

With `NODE_OPTIONS` unset or empty, both Windows commands limit concurrent test files
in each group to `max(1, min(3, availableParallelism() - 1))`. Each file can
start additional Git, Node and shell processes. After structural checks, the local
selection runs the audit search unit suite alone before the remaining files.
Its worker deadlines include replacement startup, which can time out under
competing process launches. A failure stops the selection. Each group keeps its
Node summary. Linux, the Windows CI shards, `npm test` and the single invocation
with nonempty `NODE_OPTIONS` use their existing scheduling without this cap
or the timing records below.

The runner prints the run's directory under `dist/check-<unique>/` when available.
In `plan.json`, `files` lists all groups' files in package order. Its zero-based
indices identify the workers' `<index>.start.json` and `<index>.exit.json` files.
Both record `file` and a UTC `timestamp`. The exit record adds the worker's exit
`code` and `duration_ms` from preload to exit. Concurrent durations overlap.
Use the full command's elapsed time for comparisons.

From the repository root in PowerShell, substitute the printed directory to see
the ten longest recorded durations and any missing exits after an interruption.

```powershell
$run = 'dist/check-Ab12Cd'
$files = (Get-Content -Raw "$run/plan.json" | ConvertFrom-Json).files
Get-ChildItem $run -Filter '*.exit.json' |
    ForEach-Object { Get-Content -Raw $_.FullName | ConvertFrom-Json } |
    Sort-Object duration_ms -Descending | Select-Object -First 10 file, duration_ms, code
for ($i = 0; $i -lt $files.Count; $i++) {
    if (Test-Path "$run/$i.exit.json") { continue }
    if (Test-Path "$run/$i.start.json") { "Started without recorded exit  $($files[$i])" }
    else { "No recorded start  $($files[$i])" }
}
```

These local diagnostics can be incomplete. Missing records cannot establish
whether a worker is still running or a file was skipped. Use the runner's
status, test summaries and current verification evidence for delivery.

### Verification fixtures

Each `createProject` call creates a private repository and bare remote.
Pass setup files in `initialFiles` when the test needs only one revision.
This takes seven direct Git calls instead of eleven by avoiding a second
`add`, `commit`, `rev-parse` and `push` before task startup. Keep separate commits
when testing history.

The route and Dayflow-shaped tables use `fixtureEdits(p)` to save each file’s bytes
or absence before its first edit and restore them between cases. This avoids
per-file `ls-files` and `checkout` calls. Use it only for ordinary unstaged files.
Changes to the index, links or file modes need their own cleanup.

## Job layout

- `Workflow tooling checks (Linux)` runs `npm run check` in one job. That covers validation, the
  shard assignment check and the full `npm test` list. The job then runs the packaging checks.
  It builds and verifies the Claude plugin artifact (`scripts/plugin-package.mjs build` and
  `verify`), then packs and checks the release tarball (`npm run release:pack`). It builds the [bundle](RELEASE.md), checks the client
  release hash against that tarball and exports the canonical bundle hash as a job output.
- `Windows tests (shard N of 4)` are four parallel matrix jobs. Each runs one static part of the
  `npm test` list with `npm run test:shard -- N --result <file>` (npm is required because
  `tests/package.test.mjs` needs npm's environment) and uploads a result artifact
  (`windows-shard-N`). The assignment lives in `scripts/test-shards.mjs` and is balanced by
  measured per-file times. Template validation runs in shard 4, and so do the same packaging checks.
  Shard 4 records its verified bundle hash in its result.
- `Workflow tooling checks (Windows)` is an aggregate job with `needs` on Linux and all shards and
  `if: always()`. It downloads the shard artifacts and runs
  `node scripts/test-shards.mjs aggregate`. It fails unless every shard succeeded and reported
  passing tests, validation and packaging ran where they were assigned, and together the shards
  covered the `npm test` list exactly once. A missing or mismatched Linux and Windows
  bundle hash also fails this job. Archive byte checksums are platform-specific. This job keeps the required Windows context name; the
  shard jobs are not required contexts.
- **Real-PostgreSQL files.** Seven test files need a PostgreSQL server and the private service package:
  `tests/audit-schema.test.mjs`, `tests/audit-service.test.mjs`, `tests/audit-search.test.mjs`, `tests/audit-e2e-feature.test.mjs`,
  `tests/audit-e2e-bug.test.mjs`, `tests/dashboard.test.mjs` and
  `tests/release-bundle.test.mjs` (`SERVICE_FILES` in `scripts/test-shards.mjs`). `KORDRUN_TEST_PG: require` is set in
  both required jobs, so a missing server or service dependency fails them instead of skipping. The Linux job runs
  `npm ci --ignore-scripts --prefix service`, finds the newest `/usr/lib/postgresql/*/bin` with `initdb` and exports it as
  `KORDRUN_TEST_PG_BIN`. Windows shards 2, 3 and 4 run the same `npm ci` and take the binaries from the runner image's
  `PGBIN` (the step fails unless `initdb.exe` exists there; the image provides it, not verified here). Shard 1 holds none of
  these files and skips both steps; `scripts/test-shards.mjs check` fails when a service file is assigned to shard 1. The
  harness starts a throwaway cluster per run (cluster mode). The Linux job's timeout is 40 minutes; the Windows shard
  timeout stays 15 minutes. Shard weights for the new files are estimates until the first hosted run. Hosted results are
  reported in the pull request. Both dashboard and packaged server checks need OpenSSL and always create disposable clusters.
  The bundle tests copy the already installed service dependencies into an isolated extraction.
  Packaging itself uses no registry.

`npm run test:shards` (`node scripts/test-shards.mjs check`) fails when a test file in
`package.json` is missing from the assignment, assigned twice, or assigned but no longer listed.
After adding a test file to `package.json`, add it to the lightest shard in
`scripts/test-shards.mjs`. A shard's wall time is roughly the larger of its longest file and a
third of its summed file times, because `node --test` runs about three files at once on a 4-vCPU
runner. `tests/audit-sync.test.mjs` (about 8 minutes, estimated from a local Windows measurement)
is the longest file; `tests/config-runtime.test.mjs` (about 6.3 minutes measured) is the longest
measured one.

Repository protection is a separate GitHub setting. Its actual installation and final-head CI
results are recorded in the extraction task; this file does not itself enforce merge protection.

## Active main protection (2026-12-05)

The owner authorized public source visibility. The active [Protect main ruleset](https://github.com/mmihaylov94/kordrun/rules/28811356)
requires a PR and these two GitHub Actions checks on the current source head:

- `Workflow tooling checks (Linux)`
- `Workflow tooling checks (Windows)`

Branches must be up to date and review conversations resolved. Main deletion and force-pushes are
blocked, with no bypass actors. Squash is the allowed merge method; zero approvals are required.
The earlier private-plan restriction is preserved as historical evidence in the extraction task;
it no longer blocks protection. The npm package remains unpublished with `private: true`.

## Workflow inventory for readiness

`runtime ci-readiness` derives the applicable workflows and their check names from `.github/workflows` at the intended head, with literal matrix expansion; a `push` trigger is decided against the task's head branch. In this workflow, `Workflow tooling checks (Linux)` and the `Windows tests (shard N of 4)` names come from literal job names, with a literal matrix for the shards. The aggregate `Workflow tooling checks (Windows)` job has `if: always()`, so the scanner reports it as `job-condition`. Kordrun's own CI bundle therefore records a job decision for it (`fact: "job:windows"`, `expected_checks: ["Workflow tooling checks (Windows)"]`). Kordrun's delivery waits with `ci wait --timeout-minutes 45`. Anything the scanner cannot determine (expression or YAML-typed names, `if`-conditioned or `uses` jobs, dynamic matrices, branch globs, unparseable files) needs an audited decision in the CI bundle; without it readiness stays unverified. The required contexts above are not changed by this.
