# Check run S2: npm run check on snapshot 829077f9 (coordinator as single check runner)

- Snapshot: working tree on feat/2026-12-09-project-skills-agents-testing, HEAD 69d000c plus uncommitted
  changes after repair round 1; content fingerprint 829077f9811372327204c5a448df23db1c143d4618136dead82b7269a117d1b6 (evidence/003-content-manifest.json; delta from
  S1 listed by `fingerprint --compare` against evidence/001-content-manifest.json: 19 changed files, no
  additions or removals).
- Command: `npm run check` (validate, test:shards check, npm test), cwd repository root, Windows 11,
  Node v26.13.1, Git Bash. Started 2026-12-09T21:46:36Z, ended 2026-12-09T22:23:57Z.
- Exit status: 0. After the run `fingerprint --compare evidence/003-content-manifest.json` reported
  `unchanged: true` (content did not change during the run).

## Results (verbatim summary lines)

```
> npm run validate && npm run test:shards && npm test
> kordrun@0.3.0-dev.0 validate
> node tools/workflow/validate.mjs
Workflow definitions and required files are valid.
> kordrun@0.3.0-dev.0 test:shards
> node scripts/test-shards.mjs check
Windows shard assignment covers package.json's 64 test files exactly once.
  shard 1: 15 files, sum 1011.9 s, longest tests/config-runtime.test.mjs 376.8 s, estimated wall about 377 s (estimated weights: tests/kordrun-repair.test.mjs)
  shard 2: 20 files, sum 831.2 s, longest tests/override-runtime.test.mjs 318.9 s, estimated wall about 319 s (estimated weights: tests/verify-run-race.test.mjs)
  shard 3: 14 files, sum 1006.8 s, longest tests/profile-record.test.mjs 278.1 s, estimated wall about 336 s
  shard 4: 15 files, sum 835.6 s, longest tests/verify-run.test.mjs 210.5 s, estimated wall about 279 s
ℹ tests 2063
ℹ suites 8
ℹ pass 2011
ℹ fail 0
ℹ cancelled 0
ℹ skipped 52
ℹ todo 0
ℹ duration_ms 2234487.2184
exit=0
```

Skips (52) are the existing platform/opt-in skips (Windows symlink and mode tests, opt-in live Dayflow
checks), unchanged in kind from S1. The two S1 failures (tools/workflow/workflow.test.mjs :271, :536) pass.
Full log kept outside the repository (scratch, not committed). This is local verification only; hosted CI
for the published head is reported in the pull request.
