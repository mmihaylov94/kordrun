# Check run S1: npm run check on snapshot f09a835a (coordinator as single check runner)

- Snapshot: working tree on feat/2026-12-09-project-skills-agents-testing, HEAD 69d000c plus uncommitted
  changes; content fingerprint f09a835ad2d928e5715dbb0c6e037c4d5a9ce5a689902d2d42df8b4cf1b3392e
  (evidence/001-content-manifest.json). Writes were frozen during the run.
- Command: `npm run check` (validate, test:shards check, npm test), cwd repository root, Windows 11,
  Node v26.13.1, Git Bash. Started 2026-12-09T20:32:37Z, ended 2026-12-09T21:12:04Z.
- Exit status: 1 (failed). Not a pass.

## Results (verbatim summary lines)

```
> npm run validate && npm run test:shards && npm test
> kordrun@0.3.0-dev.0 validate
> node tools/workflow/validate.mjs
Workflow definitions and required files are valid.
> kordrun@0.3.0-dev.0 test:shards
> node scripts/test-shards.mjs check
Windows shard assignment covers package.json's 64 test files exactly once.
  shard 1: 15 files, sum 877.1 s, longest tests/config-runtime.test.mjs 376.8 s, estimated wall about 377 s (estimated weights: tests/kordrun-repair.test.mjs, tests/routing-skills.test.mjs, tests/routing-agents.test.mjs)
  shard 2: 20 files, sum 808 s, longest tests/override-runtime.test.mjs 318.9 s, estimated wall about 319 s (estimated weights: tests/verify-run-race.test.mjs, tests/config-specialists.test.mjs, tests/test-writer-routing.test.mjs)
  shard 3: 14 files, sum 867.2 s, longest tests/profile-record.test.mjs 278.1 s, estimated wall about 289 s (estimated weights: tests/routing-record.test.mjs)
  shard 4: 15 files, sum 835.6 s, longest tests/verify-run.test.mjs 210.5 s, estimated wall about 279 s
ℹ tests 2061
ℹ suites 8
ℹ pass 2007
ℹ fail 2
ℹ cancelled 0
ℹ skipped 52
ℹ todo 0
ℹ duration_ms 2363602.3157
```

## Failures

```
2185:✖ tooling validator detects writable reviewer tools and permission expansion (1984.8532ms)
2202:✖ validator enforces the intended model and effort profiles for all seven roles (1649.6473ms)
2233:✖ failing tests:
2236:✖ tooling validator detects writable reviewer tools and permission expansion (1984.8532ms)
2261:✖ validator enforces the intended model and effort profiles for all seven roles (1649.6473ms)
```

Both are in tools/workflow/workflow.test.mjs (:271 and :536). Assertion detail (verbatim):

```
actual: [ '.claude/agents/dayflow-test-writer.md: model/effort profile invalid' ],
expected: [],
```

Cause (coordinator reading): these tests call `validate()` on the Dayflow template definitions with the
default profiles (validatorProfiles: shared defaults, now test-writer medium); decision 003 validates the
templates against the Dayflow example profiles (templateProfiles). Not covered by any writer's scoped
set. Routed to repair round 1 (decision 006 addendum).

Full log kept outside the repository (scratch, not committed); 2061 tests ran.
