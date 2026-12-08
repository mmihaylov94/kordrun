# F001 evidence 003: focused checks on the joined repair snapshot

Snapshot: fingerprint `db08077a173f458db450784a226b52ed1fabb2057ff028b4fd1fa9f602968930` (evidence/002-content-f2.json),
taken after D049 and D050 and before the docs-only corrections of D052. D052 changes only docs/USER_WORKFLOWS.md and
docs/AGENT_AUDIT.md, which none of these suites read.

Files run: tests/kordrun-collector-ownership.test.mjs, tests/kordrun-cli.test.mjs, tests/kordrun-repair.test.mjs,
tests/kordrun-plugin-only.test.mjs, tests/package.test.mjs, tools/workflow/collector.test.mjs (`node --test
--test-concurrency=1`, with `npm_execpath` set to the installed npm so that package.test runs as under `npm test`).

| Platform | Node | Result | Duration |
| --- | --- | --- | --- |
| Windows 11, working tree | v26.13.1 | 226 tests, 226 passed, 0 failed, exit 0 | 1240 s |
| WSL2 Ubuntu, copy of the working tree in a temp dir | v22.23.5 | 226 tests, 223 passed, 1 failed, 2 skipped, exit 1 | 366 s |
| WSL2, rerun of tests/package.test.mjs with the correct npm path | v22.23.5 | 2 passed, 0 failed, exit 0 | |

The one WSL failure was `package.test` ("private archive installs offline…"), with
`Cannot find module …/node/22.23.5/bin/npm-cli.js`. The coordinator's run script had given `npm_execpath` a path that does
not exist. The rerun with `…/lib/node_modules/npm/bin/npm-cli.js` passed. The skipped Linux tests are Windows-only
(for example the MA1 folder lock).

Notes:
- An earlier Windows run with `npm exec --offline -- node` was stopped after the repair changed the code. That command
  resolved `node` to a cached npx `node@26.4.0` package rather than the system Node. The run above uses the system Node.
- No leftover test processes remained after the stopped run (checked by command line).
- The regression file reproduced the defect on the unfixed code (D045: cases 1, 2 and 4 failed). On this snapshot it
  passes 16 of 16 on both platforms. On Linux the CLI collector cases use the fixture scheduler, as the other
  packaged-CLI suites do.
