# Follow-up full check (single run on the stable snapshot)

- Runner: coordinator (sole runner; no writer active). Raw output: [017-full-check.log](017-full-check.log).
- Command: `npm run check` (`npm run validate && npm test`; the test script runs workflow, agent-audit, collector,
  package, plugin, config-json, config-loader and config-contract tests), cwd repository root.
- Environment: Windows 11 Home 10.0.26300, Node v26.13.1, npm 11.20.0, HEAD `cc45159` plus the uncommitted
  follow-up changes (`tools/workflow/config-loader.mjs`, `tests/config-loader.test.mjs`, `docs/CONFIG_LOADER.md`).
- Content manifest before the run: [016-check-content.json](016-check-content.json), fingerprint
  `62763aad92c1153a9d3ccc476d407df4004242e70987e7cbe53554e377f5763a`. Manifest after the run: identical fingerprint
  (no content change during the run). Delta from the reviewed snapshot 015: only `docs/CONFIG_LOADER.md`.
- Result: exit 0; validate passed; tests 653, pass 649, fail 0, cancelled 0, skipped 4; duration about 4 minutes.
- Skips (all host capability, none from the follow-up tests):
  - P-10 file symlink leaving the repository — EPERM (symlink privilege).
  - F-4 symlink loop — EPERM.
  - [efficiency] executable-mode manifest change — Windows has no Unix modes.
  - [efficiency] symlink target manifest — file symlink unavailable for this Windows account.
- Not covered locally: Linux (symlinks instead of junctions for the FU link tests) — covered only by hosted CI on
  the pushed head.
