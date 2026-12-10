# Runtime implementer resume (D015, W-impl-runtime) — durability of recorder writes in the store

Open item from your report (agents/011-impl-runtime-result.md): records and evidence that task-record.mjs writes into
the central store are not fsynced. The plan requires durable writes for tree tasks ("record and evidence writes in a
tree are fsynced"; the request: "write the full audit to a durable local store outside the checkout before uploading").
Make every write the recorder performs for a tree task (records/NNNNNN.json exclusive creates, generated views, legacy
backups if any) durable: write, fsync the file, and fsync the parent directory where the platform supports it (skip the
directory fsync on Windows), only when the task-file root is central (durable: true). Repository tasks must stay
byte-identical in behavior and performance (no fsync added there).

Ownership: tools/workflow/task-record.mjs and tools/workflow/task-files.mjs only for this assignment. Verify with
`node --test tests/batch-record.test.mjs`, `node --test tests/audit-sync.test.mjs`, `node --test tests/audit-optout.test.mjs`,
`node --test tests/config-runtime.test.mjs` on Windows, one at a time. The service implementer is fixing service/**
concurrently and will run the e2e files after its edit; do not run the e2e files yourself. Report exact counts.
