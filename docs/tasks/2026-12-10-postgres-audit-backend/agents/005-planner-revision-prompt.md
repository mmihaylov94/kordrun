# Planner revision brief (D005, W-planner, resume)

Apply the accepted critique corrections to the final plan. Inputs: agents/004-critic-result.md (findings) and
decisions/003-critique-dispositions.md (what is accepted, rejected and cut). Return a compact revision (plan revision 3)
that lists only changed sections in full, by plan section number of agents/002-planner-result.md, so that plan 002 +
this revision is the complete plan. Required content:

1. Central settings file (B1): file name/locations, schema (`schema_version`, `database{...}`, `service{...}`,
   `service_url`, `ca_file`, `credential_dir`, `sync_dir`), environment override name, the new module name and exports,
   how the service package and the runtime read it, and the collector-identity equality test. Updated owner dev-file
   example and pilot command sequence (they now name `audit-central.json`; for local tests a separate dev file pointed to
   by `KORDRUN_TEST_PG_CENTRAL_FILE` or similar).
2. Sync bookkeeping (M1): exact pending rule, batch key, outbox and ack formats (documents and telemetry), crash windows
   and how each is recovered.
3. Tree-aware binding and capture (M2) and the root abstraction (M3): the abstraction's name and shape, every call site
   to change (file:function), and the source-scan test.
4. Entry points (M4): a table mapping /kordrun:task, /kordrun:bug, /kordrun:follow-up and the commit/ci/test skills to the
   runtime commands the e2e runs; the skill/doc deliverables with acceptance checks and owner (assign them to I2 unless a
   reason exists); legacy start-task refusal.
5. M5, M6 and the accepted minor items, as concrete plan changes.
6. Updated slices/ownership (I1 service package; I2 runtime, central settings module, skills/plugin docs, validate.mjs;
   T1 tests, CI and shards; docs drafter for the remaining docs), updated and renumbered acceptance criteria (complete
   list), the cut items removed, and the updated scoped checks.
Keep it compact. Do not reread files unless a call-site list needs confirmation.
