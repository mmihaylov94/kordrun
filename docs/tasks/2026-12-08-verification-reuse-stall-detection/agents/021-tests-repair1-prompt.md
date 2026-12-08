# D021 — resume W-tests: repair round 1 tests

Review: `agents/018-reviewer-result.md`; dispositions: `plan/007-review-dispositions-r1.md`; decision C11. Implementers
A (D019) and B (D020) change the code in parallel to these settled behaviors; write tests for them (your owned test
files; `tests/ci-readiness.test.mjs` new block only; `tests/verification.test.mjs` AT-12 regex):

1. M1: `check` covers `validate` (`reads_neutral_paths: true`), docs-only neutral change with tools recorded →
   `check` run (`reads-neutral-paths`), `validate` `covered-by-run`; and the same without the flag → reused /
   covered-by-reused.
2. C11: `targeted` scope, shared paths declared, no prior and no reused case → `device.expansion-unverifiable`;
   same with `expanded` → accepted; same with no shared paths declared → accepted.
3. Minor 1: `expanded`/`full` with `cases: []` → `device.scope-needs-case`.
4. Minor 2: limit 2, R001–R003 completed with all acceptance results invalid (environment issue) → status
   `blocked-environment`.
5. Minor 4: `progress --now` set before a later outcome record → not `idle` (pending at that time).
6. Minor 5: make the resume-under-lock assertions in `tests/progress-runtime.test.mjs` unconditional (exit 0, a
   `progress` member, `recorded: false`, reason `task-locked`) — check what the implementation actually does for the
   unconfigured fixture and assert that deterministically.
7. Minor 7: CI readiness with an unknown `device_status` value (inject through a stubbed check output if the CLI path
   cannot produce one) → blocked `device-unknown-status`.
8. Nit: case result `failed` with an `environment_issue` → `device.shape`.
9. Nit: tighten the AT-12 import regex in `tests/verification.test.mjs` to match only real `import … from '…'` /
   `export … from '…'` statements and `import('…')`, so string text containing `from '` is not treated as an import;
   keep every existing allowed-import assertion.
10. Nit: a test that the never-neutral lists in `tools/workflow/config-loader.mjs` and
    `tools/workflow/verification-route.mjs` agree.

Once both implementers' changes are present (check for `device.expansion-unverifiable` and `device-unknown-status`
in the modules), run once: `node --test` over your changed test files plus `tests/verification.test.mjs`. Do not run
the full suite (the next single check run follows the join). Report files, cases, commands and results, and any
suspected implementation defect with evidence.
