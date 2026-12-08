# D044: W-reviewer (resume), review of the hosted-CI teardown fix

The first hosted CI run failed on Windows in two teardown hooks (evidence/021-hosted-ci-run1.md). W-tests changed only
`world.cleanup` in tests/kordrun-fixtures.mjs (D043, agents/043-tests-ci-cleanup-result.md; commit 3f58339). Review
`git diff 9aa6e78 3f58339 -- tests/kordrun-fixtures.mjs`, read-only:

- Can it kill a process that is not this world's, or remove anything outside the world folder?
- Does it hide a real failure? (A leftover folder now warns instead of failing; a collector that still answers on the
  world's port after cleanup now fails explicitly.)
- Anything else that makes the suite less trustworthy.

This file is packaged (`tests/*.mjs`), so the release_hash of the head changes; that is recorded separately. Rank
findings blocker, major, minor or nit. Keep your turns few.
