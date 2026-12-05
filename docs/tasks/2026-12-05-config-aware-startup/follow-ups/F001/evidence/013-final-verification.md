# F001 evidence 013: final verification

Runner: the coordinator was the only runner for both stable snapshots below. Platform: Windows 11, Node 26
(local). Linux and Windows hosted CI results belong to PR #5.

## Snapshot a8506918 (code, tests and applied docs; evidence/009-content.json)

Log: 010-final.log. `fingerprint --compare` against 009 after the run: unchanged.

| Command | Result |
| --- | --- |
| `npm run validate` | exit 0 |
| `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs` | 13/13 |
| `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs` | 129/129 |
| `node --test tools/workflow/workflow.test.mjs` | 55 tests: 53 pass, 0 fail, 2 skipped (pre-existing Windows skips) |
| `npm run test:package` | 1/1 |

## Snapshot 71c122aa (delivery; evidence/012-content.json)

The only change from a8506918 is a prose-only wording correction (D037) in three docs: plugin/docs/WORKFLOW.md,
docs/WORKFLOW_CONFIG_CONTRACT.md and docs/CONFIG_LOADER.md (012-compare-009.json). The checks that read
documentation or the plugin artifact were re-run (log: 011-post-docs.log):

| Command | Result |
| --- | --- |
| `npm run validate` | exit 0 |
| `node --test tests/plugin.test.mjs` | 12/12 |
| `npm run test:package` | 1/1 |

Every other suite reuses the a8506918 results, because none of its inputs changed.

## Reuse of earlier evidence

The parent's full `npm run check` (evidence/002-full-check.log) and its delivery checks (evidence/011) remain
valid for files F001 did not touch. F001 changed tools/workflow/project-context.mjs, tests/config-runtime.test.mjs,
tests/runtime-fixtures.mjs and five docs. The suites that cover those files were re-run above.

## Simulated and real

- **Simulated** (test-only `--import` preload, selected by `KORDRUN_TEST_FAULT`; production code never reads it):
  - EBUSY on removal of the temporary directory;
  - a failing `git worktree remove`;
  - a failing `git rev-parse --git-common-dir`;
  - the link/junction swap;
  - deleting or rewriting `<worktree>/.git`.
- **Real:** the failing post-checkout hook that leaves an untracked file, the stale prunable worktree, and the
  junction itself (created for real, not skipped).
- **Untested:** real Windows file locks, and Linux runs other than hosted CI.
