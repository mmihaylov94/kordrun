# F001 verification round 0 (snapshot 5989fca3, before review repairs)

**Result: FAIL.** `npm run check` exited 1, with 2 failures. This snapshot is not a passing gate.

## Run

- **Runner:** the coordinator, the only check runner. The W-reviewer review (read-only) ran at the same time.
- **Command:** `npm run check` from the repository root.
- **Environment:** Windows 11, Git Bash, Node v26.13.1.
- **Content:**
  - Before: fingerprint 5989fca3983007fa04f300894579ee7c11041e0b346d41cde5513db396e4ed9f ([003-content.json](003-content.json)).
  - After: `fingerprint --compare` reported the content unchanged (added, removed and changed all empty).

## Result

- Exit 1. 1074 tests, 1053 pass, 2 fail, 19 skipped. About 1236 s, roughly twice the parent task's 611 s.
- Log: [004-full-check.log](004-full-check.log).

## Failures

Both are fixed subprocess timeouts. Neither test file was changed in this round.

- **`tests/package.test.mjs`, "private archive installs offline …":** `spawnSync … ETIMEDOUT`, status null. `npm pack` has a 60 s limit.
- **`tests/plugin.test.mjs`, "installed launcher works in a different repository …":** the CLI exit status was null, a timeout.

## Isolated reruns on the same snapshot

Nothing else was running, and the content was unchanged before and after
([005-timeout-rerun.log](005-timeout-rerun.log)):

- `node --test tests/package.test.mjs tests/plugin.test.mjs`: 14 tests, 13 pass. The one failure is the package
  test's own guard, "Run package tests through npm test", because it needs `npm_execpath`. The
  installed-launcher test passed.
- `npm exec --offline -- node --test tests/package.test.mjs`: 1 test, 1 pass, in 7.7 s.

## Assessment

- The evidence fits load-induced timeouts during the parallel review, but the full run is still recorded
  as failed.
- Review repairs change the content anyway. The gate is a fresh full check on the repaired snapshot,
  with no other agent running.
