I found no blockers and no major findings. All accepted repairs are in place, and none of the decision 005 test edits weakens an assertion. The gate stays **open**: the full Windows and Linux `npm run check` and hosted CI at the frozen snapshot S2 have not run yet. I have not reviewed results from them; as before, this was read-only and I ran nothing.

## Repairs: all confirmed
| Finding | Status | Evidence |
|---|---|---|
| M1 loose loopback check | Fixed | `tools/workflow/audit-sync.mjs:459-464` accepts only an IPv4 literal in 127/8, `localhost` or `::1`; `:470` uses it. Unit vectors at `tests/audit-sync.test.mjs:494-499`. |
| M2 status byte-identity skipped in CI | Fixed | `fetch-depth: 0` in all three checkouts (`workflow-tools.yml:39, 137, 250`). Under CI or require mode a missing base commit now fails instead of skipping (`tests/audit-optout.test.mjs:17, 167`). |
| M3 `require` TLS unverified | Disposition accepted (already covered) | `tests/audit-service.test.mjs:410-413` runs `sslmode: require` against a TLS cluster; `:415-417` shows verify-full without the CA is refused. |
| Minor 1 hook regression | Fixed | `plugin-runtime.mjs:536` checks the raw opt-in bytes before resolving any central settings. |
| Minor 2 status gating | Fixed | `audit-sync.mjs:715` returns false on a resolution error. |
| Minor 3 torn ack line | Fixed | `audit-sync.mjs:83-97` adds a newline before appending; the test asserts one round (`tests/audit-sync.test.mjs:245`). |
| Minor 4 silent skips | Fixed | `audit-sync.mjs:304` reports `unsafe-path` as blocked; verify exits 1 on any blocked file (`:742`). |
| Minor 5 directory fsync | Fixed | `audit-sync.mjs:60-77, 96`. Directory fsync is still never exercised on Windows (skipped by design). |
| Minor 6 body size | Fixed | 24 MiB cap on the serialized size (`audit-sync.mjs:37, 535-546`). |
| Minor 7 orphan credential | Fixed | `service/lib/credentials.mjs:42-93`: full write, fsync, then close; on any failure it unlinks the file, revokes with `out-write-failed` and reports only the key ID. |
| Minor 8 commit/ci skill steps | Fixed | Inline qualifiers at `commit/SKILL.md:60, 63, 82-83` and `ci/SKILL.md:131`. |
| Nit `replication` | Fixed | `pg-config.mjs:101` now sets `replication: false`. |

## Decision 005 test edits
1. **Non-loopback http test** (`tests/audit-sync.test.mjs:501-515`): adding `notes.md` does not weaken anything. But the test is weak and would still pass with M1 reverted (minor finding R1 below).
2. **plugin-install AC-01 count 50 → 55**: matches the four new runtime modules and the v3 schema (`scripts/plugin-package.mjs:17, 20`).
3. **Minor 7 unit tests** (`tests/audit-service-unit.test.mjs:454-487`): meaningful. They cover exactly one fsync, a result that never contains the secret, file removal, exactly one revocation with the right parameters, exit 1, details limited to `key_id` and `revoked`, and a message with no token.

## New minor findings
- **R1. The insecure-URL integration test cannot detect a regression** (`tests/audit-sync.test.mjs:509-514`).
  - The explicit-sync connect timeout is 5 s (`audit-sync.mjs:40`), so an actual connect attempt to `10.255.255.1` still finishes inside the 15 s limit.
  - The client reports failures as `network` or `connect-timeout`, so the `ETIMEDOUT|ECONNREFUSED` regex can never match.
  - `posts.length` is on a fake service at a different address, so it is zero regardless.
  - Fix: assert that the output contains `insecure-service-url` (it becomes `last_error`) and tighten the time limit below 5 s.
- **R2. The harness `PGBIN` fallback does not work, and the docs describe it** (`tests/pg-harness.mjs:47, 53, 218, 231`).
  - `setupPostgres` calls `loadPg()`, which deletes every `/^PG/i` variable, including `PGBIN`, before `locateBinDir()` reads `process.env.PGBIN`.
  - CI is unaffected because the workflow exports `KORDRUN_TEST_PG_BIN`. Locally, a Windows user relying on `PGBIN` gets "no PostgreSQL server binaries".
  - The claim appears in `pg-harness.mjs:7` and `docs/AUDIT_BACKEND.md:133`.
  - Fix: read `PGBIN` before the scrub, or drop the claim.
- **R3. Two inaccurate statements in `docs/AUDIT_BACKEND.md`.**
  - `:48` says triggers make every table append-only, but `schema_migrations` has no trigger (by design; the drift test updates it). Say "every data table".
  - `:203` says "The `task_json` sent with a batch is advisory. The service derives the task's identity from its records." Neither half is right: `task_json` is parsed from the batch's `task.json` document at task creation (`service/lib/ingest.mjs:60-67, 117-118`), and identity comes from the batch `task` header, not from records. Reword it.
- **R4. Nit:** `docs/AUDIT_BACKEND.md:24` says the service imports "only two" root modules. `audit-central-config.mjs` itself imports `machine-local.mjs` and `config-json.mjs`; add "and their imports".

## Areas reviewed this round with no further findings
- **Real-PostgreSQL tests:**
  - `KORDRUN_TEST_PG=require` turns any unavailability into a failure (`pg-harness.mjs:38-41`).
  - The `kordrun` database is refused before connecting (`:228`, tested in `tests/audit-schema.test.mjs:19-46` with an unreachable host) and checked again after connecting via `current_database()` (`:245-246`).
  - Settings never appear in output (`assertNoSettings` in `audit-schema.test.mjs:56-58`; `audit-service.test.mjs:399`).
  - Denials return 42501 for DDL, UPDATE, DELETE and TRUNCATE.
  - Project boundaries hold on every route: 403 for project mismatch, 404 for another project's task, and a hijack attempt is refused (`audit-service.test.mjs:135-157`).
  - Environment isolation holds with garbage `PG*` variables and a `PGPASSFILE` holding the correct password (`:381-400`).
  - Clean-repository checks pass in both e2e files (`audit-e2e-feature.test.mjs:223-227`, `audit-e2e-bug.test.mjs:144-148`).
- **CLI status:** `tools/cli/lifecycle.mjs:1504-1520` and `tools/cli/main.mjs:128-138` are gated, make no network call, and print counts and codes only, with no URL or paths.
- **Packaging:**
  - The root `files` list has no `service/` (`package.json:14-32`).
  - `tests/package.test.mjs:44, 59, 104-105, 141-158` checks that there is no `service/` path, no lifecycle scripts, and that the service package pins `pg` exactly with a lockfile.
  - `tests/release.test.mjs:72-87` checks that the release tarball has no `service/`, no `node_modules` and no static `pg` import.
  - The plugin list adds only the four modules and the v3 schema.
  - `SERVICE_FILES` keeps shard 1 free of PostgreSQL files (`scripts/test-shards.mjs:34-35, 109`).
- **Skill central-audit blocks** (task, bug, follow-up, commit, ci, test): commands and fields match the runtime (`audit.audit_dir`, `audit.scratch_dir`, `runtime sync`, `summary --write`). None tells the coordinator to commit audit folders.
- **Docs:** README, AGENTS, CLAUDE (`CLAUDE.md:19`), the roadmap (status line `:4`, execution order `:193-237`, checklist `:209-227`), and `AUDIT_BACKEND.md` all mark live, pilot and hosted-CI items as pending and claim nothing undelivered. A pattern scan of `AUDIT_BACKEND`, `USER_WORKFLOWS`, `AGENT_AUDIT`, `WORKFLOW_CONFIG_CONTRACT`, `CONFIG_LOADER` and `CI` found no hosts, ports, passwords, tokens or URLs with real values; only placeholders and existing documentation links.

## Not reviewed
- The full `git diff 77db725 -- tools/workflow/plugin-runtime.mjs` line by line. Without a shell I reviewed the call sites (record, report, sync, start, resume, bind, hook, prepare) but not consumer deps, verify run, override and progress line by line.
- `tests/audit-invariants.test.mjs` (source-scan allowlist, `pg` import scan) and `tests/audit-config.test.mjs`. These are covered only by the passing runs in evidence/005.
- The rest of the e2e tests beyond their clean-repository and boundary sections.
- Visual Markdown rendering of the roadmap list layout (agent 023, item 7).
- `USER_WORKFLOWS.md` and `WORKFLOW_CONFIG_CONTRACT.md` sections 18-19 beyond the secrets scan.

## Acceptance criteria still unverified
- **14 (both TLS modes on Windows):** depends on `openssl` being on the Windows runner; the TLS test fails under require mode without it.
- **25:** status byte-identity has only run locally so far; CI confirmation comes at S2.
- **27, 31:** depend on the S2 checks and hosted CI.
- **24:** the final report must state that live slash commands and permission prompts were not run.
- **29:** the roadmap's own checklist row 13 still says "pending: independent documentation review"; this re-review covered the docs except the gaps above.

## Gate
Open. There are no blockers or majors. R1 to R4 are optional to fix before S2: R1 and R2 are small test and harness fixes, R3 and R4 are doc wording. The gate closes once the full Windows and WSL `npm run check` and both required hosted checks pass at S2.

Files referenced:
- c:\Users\mmiha\Programming\kordrun\tests\audit-sync.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\pg-harness.mjs
- c:\Users\mmiha\Programming\kordrun\docs\AUDIT_BACKEND.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\credentials.mjs
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml

Project skills: none were listed, so none were applied.
