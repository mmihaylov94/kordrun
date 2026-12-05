# Final verification — delivery snapshot

Snapshot: evidence/009-content.json, fingerprint
c00880bac9d3e152b3e27303993cd9ebcd95bd88f786c3aaba66bdf597a4f6e6. The fingerprint was the same before
and after the run. Runner: coordinator, the only runner, with no other writer active.
Environment: Windows 11, Node v26.13.1, npm 11.20.0, git 2.45.1.windows.1.

| Command | Exit | Result | Log |
| --- | --- | --- | --- |
| `npm run validate` | 0 | passed | evidence/010-final-scoped.log |
| `node --test tools/workflow/workflow.test.mjs tests/plugin.test.mjs tests/config-runtime.test.mjs tests/config-contract.test.mjs` | 0 | 171 tests, 169 pass, 0 fail, 2 skipped (Windows-only manifest cases) | evidence/010-final-scoped.log |
| `npm run test:package` | 0 | 1/1 | evidence/010-final-scoped.log |

## History and reuse

- Full `npm run check` on 7eacc0eb: 730 tests, 726 pass, 0 fail, 4 Windows-only skips
  (evidence/002, evidence/003).
- Repair round 1 on 59ae8ea2: scoped suites green (evidence/005).
- First final attempt on e75296b1 (evidence/007-final-scoped-attempt1.log): 3 failures, all in
  round-2 tests that had not run before. One assertion contradicted decision D-06 n1, and one hook was
  still installed while the printed commands ran. They were fixed in D022, so this is not a code
  defect.
- Suites whose dependencies have not changed since the full check stay valid from
  evidence/002 under the reuse rule: collector, collector-lifecycle, config-json, config-loader and
  agent-audit. Their imported modules (collector*, audit-store, audit-report, agent-audit,
  claude-settings, config-*) are unchanged since 7eacc0eb. The files changed after it are
  plugin-runtime.mjs, project-context.mjs, task-record.mjs (BOM escape), tests and docs. They are
  covered by the suites in the table above (grep of imports: workflow, plugin, config-runtime,
  config-contract, package, plus validate.mjs).

## Limitations

- Local runs were on Windows only. Linux and Windows results come from hosted CI on the PR head.
- These were not exercised: a real `git worktree remove` failure caused by Windows file locks, the
  prune-skip branch, and a real `/kordrun:` Claude invocation against a configured repository.
- In the prune-scope tests, worktree removal always succeeds (agents/021, minor 6).
