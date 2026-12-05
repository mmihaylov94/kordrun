The D023 correction is made, and the focused run is clean: 380 tests, 378 pass, 0 fail, 2 skipped.

- **Edit:** in the FU-AC-8 "every branch mode" test, I replaced the new-mode input `origin/bad..ref` with `origin/feat.`. That is the only line changed, and the assertions are as before. The fake `refNameValid` already rejects it, because it rejects any name ending in `.`, so the fixture file is untouched.
- **Run:** I ran only `node --test tests/config-loader.test.mjs` against the current loader. The full output is in `c:\Users\mmiha\Programming\kordrun\.kordrun\fu-green-2.log`.
- **Skips:** both skips are existing tests, not mine, and both skipped with EPERM on this host.
  - P-10 "a file symlink leaving the repository is path.outside-repository" (needs privileges to create a file symlink).
  - F-4 "a symlink loop inside tasks.root or scratch_dir is a path diagnostic" (cannot build a symlink loop here).

The edited test is `c:\Users\mmiha\Programming\kordrun\tests\config-loader.test.mjs`.
