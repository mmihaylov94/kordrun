D036 — W-tests: focused fix of a flaky assertion in RC-11 (hosted CI failure on the Kordrun audit closure head).

Hosted "Workflow tooling checks (Windows)" failed on PR #10 head `141857f` (run 47703572682, job 146252863398):
`not ok 745 - RC-11 / M2 install refuses ...`, error `mismatch: no value in the message`, at
`tests/rename-compat.test.mjs:276`. The same code passed on `97b03a3` (run 47702415996), and the head only adds task
audit files.

Coordinator diagnosis (verify it):
- `canaryPath(t, label)` (`tests/step5-fixtures.mjs:44-47`) returns `<tmp>/kordrun-canary-XXXXXX/canary-<label>-x7q2/store`.
  Its `XXXXXX` is the random `mkdtemp` suffix.
- In the `mismatch` case the test expects path `b` to be echoed (`:274`) and forbids the substring `canary-a` (`:269`, `:276`).
- When b's random suffix starts with `a`, the echoed directory name `kordrun-canary-a…` contains `canary-a`, so the
  assertion fails even though no value leaked.
- `conflicting variables` has the same exposure: `a` is passed as the data directory and may be echoed, while
  `canary-b` is forbidden.

Task (owned file: `tests/rename-compat.test.mjs` only; do not touch production code or other tests):
1. Make the forbidden-value check unambiguous without weakening it. For example, forbid the full label token
   `canary-<label>-x7q2` (the random suffix has no `-`, so it cannot form that token), or forbid the forbidden canary's
   full path. Keep every other assertion as it is.
2. Search the other step 5 test files for the same substring-vs-random-suffix pattern and report any you find (fix
   only in rename-compat.test.mjs).
3. Run `node --test tests/rename-compat.test.mjs` once normally. Also prove the fix with a deterministic check, for
   example a temporary local run that forces a suffix starting with `a`/`b` (not committed), or reasoning shown with
   the exact strings. Report the before/after evidence.

Do not run the full suite; the coordinator runs the shared checks. Report the diff and results.
