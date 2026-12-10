# Independent code review brief (D017, W-reviewer, kordrun:code-reviewer)

Task: docs/tasks/2026-12-10-postgres-audit-backend. Review the complete uncommitted diff against main (`git diff` plus the
untracked new files listed by `git status --short`, excluding docs/tasks/**) at frozen snapshot S1 (content fingerprint
0b521d1d1238add9b84ac818ad07e534a7dc0e98cbeffe66ebfff2ede386a874, manifest evidence/003-content-manifest.json).
Read-only. You are independent: you did not write any of this code.

Authority: the request prompts/001.md; owner answers questions/001.md (attempt 2); the plan plan/README.md (002 +
revision 005 + the dispositions in decisions/002 and decisions/003). Worker reports with deviations: agents/006, 011,
014, 015 (implementers) and 012, 013, 016 (tests).

Focus, in priority order:
1. Security: credentials and secrets never logged/printed/recorded/committed; token hashing and comparison; credential
   file creation; project boundaries on every route (reads and writes); app-role least privilege and append-only
   enforcement in 0001_audit_store.sql; pg configured from explicit options only (env scrub, password always supplied, no
   connectionString); TLS/bind policy; tests can never touch a database named `kordrun`; the harness never prints
   settings.
2. Correctness of ingestion: all-or-nothing transaction, advisory locks, idempotency and replay, record immutability,
   revision-on-change semantics, evidence hash checks, unknown tokens NULL, configured/requested/observed columns,
   event vs recorded vs ingested time.
3. Offline sync correctness: pending rule, batch key, outbox/ack crash windows, backoff bound, never changing exit codes
   or existing stdout, durability (fsync) for store writes, restart recovery, status output without network.
4. Non-opted-in projects byte-identical (the task-files abstraction and call-site migration in plugin-runtime.mjs,
   task-record.mjs, start-task.mjs, audit-report.mjs, verification.mjs); collector app files byte-identical to main.
5. Packaging: root tarball, release and plugin exclude service/ and pg; lifecycle-script-free; lockfile pinned.
6. Tests: do they assert the acceptance criteria (plan revision §10) meaningfully, or could they pass with broken code?
   CI workflow and shard changes.
7. Plugin skill/doc central-audit blocks: correct commands, no instruction to commit audit folders for opted-in tasks.

Checks: the coordinator is running `npm run check` on WSL (with real PostgreSQL clusters) and then on Windows at S1; you
will receive the actual results before your gate closes. Do not run tests yourself.

Report findings as blocker / major / minor with file:line evidence and a concrete fix, and state explicitly which
acceptance criteria you consider unmet or unverified.
