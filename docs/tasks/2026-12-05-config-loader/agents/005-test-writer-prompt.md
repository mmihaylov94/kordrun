# D005 — test writer (new) — loader tests

Task: docs/tasks/2026-12-05-config-loader (feature; branch feat/2026-12-05-config-loader; repo root
C:/Users/mmiha/Programming/kordrun). Role: kordrun:test-writer. Runs in parallel with the implementer (D004),
who is writing the modules now; they may be absent or incomplete while you write.

## Plan (authoritative)

1. agents/001-planner-result.md — revision 1 (sections marked "unchanged" in rev 3 apply).
2. agents/003-planner-resume-result.md — revision 3: **section 4 settled interface** (code only against
   it), section 8 ACs (AC-1…AC-21), the must-contain table and golden strings, D-f fake/real git split.
3. plan.md "Revision 3" settlement: A-1…A-4 accepted; the implementer edits the two schema strings.
Oracle: docs/workflow-config/VALIDATION_CASES.md; contract docs/WORKFLOW_CONFIG_CONTRACT.md.

## Ownership (write only these)

- New: tests/config-fixtures.mjs, tests/config-json.test.mjs, tests/config-loader.test.mjs,
  tests/config-contract.test.mjs.
- tests/package.test.mjs: additions only (AC-16: packed files include the three modules, the defaults JSON
  and the schema; offline-installed import smoke validating a fixture in a temp git repo). Preserve every
  existing assertion.
- Off-limits: tools/**, package.json, plugin/**, docs/**, scripts/**, .github/**.

## Requirements

- Meaningful tests mapped to ACs (name tests with the case IDs, e.g. `S-07`, `X-04`). Never weaken an
  assertion to make a test pass; a failure caused by the implementation is a finding to report.
- Both examples copied as `kordrun.config.json` into isolated temporary git repos (with referenced
  files/dirs and an ignored scratch dir) load for windows and linux without executing commands (AC-15),
  including the C-13 special-character root.
- Table-driven cases use a recording fake git; real git only for integration cases, with the isolated
  adapter (`GIT_CONFIG_GLOBAL` empty file, `GIT_CONFIG_NOSYSTEM=1`) and `GIT_OPTIONAL_LOCKS=0` snapshots.
  Keep Windows runtime well within the 15-minute CI job.
- Temp dirs under os.tmpdir() with a guarded cleanup like tests/plugin.test.mjs. Build credential-shaped
  samples from parts at run time (no literal secrets in the repo). Directory junctions on Windows for
  escape tests; skip file symlinks only on EPERM with a stated reason.
- AC-20: copy the original schema `title` and root `$comment` strings from base commit 9fb106b
  (`git show 9fb106b:docs/workflow-config/project-config.v1.schema.json`) into pinned constants.
- AC-1 static scan, AC-8/AC-21 drift guards (plugin/agents frontmatter is the only profile oracle).

## Running checks

You may run only your own new test files with `node --test <file>` once the implementer's modules exist,
to debug your tests. Do not run `npm test`/`npm run check` (the coordinator schedules the shared full run).
Failures that stem from missing/incomplete implementation: report them, do not paper over.

## Report

Files written, AC/case coverage map (case ID → test name), cases deliberately not covered and why, last
focused run (command, pass/fail counts) and the failures you attribute to the implementation.
