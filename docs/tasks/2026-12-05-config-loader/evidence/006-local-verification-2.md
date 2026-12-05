# Local verification — stable snapshot 2 (after repair round 1 and docs APPLY)

Runner: coordinator (sole check runner; no writer active). Snapshot fingerprint
`9d9cd4f10cd8a8df50d785858822ac2ea2c672ffb571094c196ace7dedb79a40` (manifest [004-content.json](004-content.json)).
Delta from snapshot 1 (`fingerprint --compare 001-content.json`): added docs/CONFIG_LOADER.md; changed
AGENTS.md, CLAUDE.md, README.md, docs/EXTRACTION.md, docs/USER_WORKFLOWS.md, docs/WORKFLOW_CONFIG_CONTRACT.md,
docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/workflow-config/VALIDATION_CASES.md, tests/config-json.test.mjs,
tests/config-loader.test.mjs, tools/workflow/config-json.mjs, config-loader.mjs, config-schema.mjs.
Code, tests and docs read by tests (contract, packaged docs) changed, so snapshot-1 evidence is not reused;
one full run was executed instead. After the run, `fingerprint --compare 004-content.json`: unchanged.

- Command: `npm run check`, cwd `C:/Users/mmiha/Programming/kordrun`; same environment as snapshot 1
  (Windows 11, Node v26.13.1, npm 11.20.0, git 2.45.1.windows.1).
- Time (UTC): 2026-12-05T12:47:42Z – 2026-12-05T12:50:12Z. Exit status 0.
- npm test: tests 631, pass 627, fail 0, cancelled 0, skipped 4, todo 0 (duration_ms 145811).
- Skips: P-10 file symlink (EPERM); F-4 symlink loop (EPERM, cannot build a loop here); two pre-existing
  manifest symlink/mode skips. So the ELOOP path and file-symlink escape are not executed on this host;
  Linux CI is expected to execute them.
- Plugin artifact: `node scripts/plugin-package.mjs build` digest
  `91de30a5f6cc2cc0be9e446d6427bf7bb2c7b43a96ac2a0b43a6538c4bed268a` — unchanged from base/installed.
- Raw log: [005-full-check.log](005-full-check.log).
- Not established locally: Node 22, Linux.
