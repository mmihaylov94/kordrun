# Verification — repair round 1 snapshot

Snapshot: evidence/004-content.json, fingerprint 59ae8ea2358bc9409282b8d6afc1e0525c5fb556099173eeeb66d522a078edc4.
Delta from the full-check snapshot (evidence/001-content.json, 7eacc0eb…), from runtime `fingerprint --compare`:
changed tests/config-runtime.test.mjs, tools/workflow/plugin-runtime.mjs,
tools/workflow/project-context.mjs, tools/workflow/task-record.mjs. Nothing was added or removed.

Runner: test writer W-tests, sole runner (agents/016-test-writer-run-result.md). Windows 11, Node v26.13.1.

| Command | Tests | Pass | Fail | Skip |
| --- | --- | --- | --- | --- |
| `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs` | 113 | 113 | 0 | 0 |
| `node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs` | 96 | 94 | 0 | 2 (Windows-only) |
| `npm run test:package` | 1 | 1 | 0 | 0 |

Reuse justification: the full `npm run check` (evidence/003) remains valid for the suites that do
not touch the changed files: collector, config-json, config-loader and validate. The changed
modules are runtime and recorder modules covered by the suites above. config-loader.mjs, the
schema, the defaults and validate.mjs are unchanged. The docs apply that follows changes
plugin/** instruction text, so `npm run validate`, tests/plugin.test.mjs and the contract and package
tests must run again on the final snapshot.
