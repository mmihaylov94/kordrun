# D025: test writer (resume): hosted CI fix (K-8)

Hosted CI on e7826cc failed in tests/verification.test.mjs (evidence/012-ci-run-1.md; decision K-8):

1. `AC14 ...` (Linux): `selectBuildCheck(p, taskPath, dec, { name: '007-verification-installed.json',
   manifestName: '007-content.json', run: options, options })` at about line 733 omits `shell`, so it
   renders `powershell` (the helper default) while the assertion compares with
   `expectedLine(..., SHELL)`, which is `posix` on Linux. Pass `shell: SHELL`. Check whether any other
   call compares a rendered line with `SHELL` while relying on the default shell, and fix those the same
   way.
2. `AC5/R3.8 ...` (Windows runner): the forms are built from `tmpdir()` before TMPDIR/TEMP/TMP are
   overridden to `p.tmp`, so the scan runs with a different temp directory. On the runner,
   `D:\a\_temp` is not under home, and its MSYS form `/d/a/_temp` is not reported. Restructure:
   - scan the forms of the process's own `tmpdir()` (and `homedir()`, the root and `p.root`) under the
     default environment;
   - then scan the forms of `p.tmp` (plus the root, `p.root` and `homedir()`) under the override.

   Keep every existing assertion, including the explicit `D:\elsewhere`, UNC and `C:/Users/someone`
   forms, the no-echo check, the leaking key and the relative-path negatives.

Implementer A is concurrently making `leakNeedles` report the backslash and doubled-backslash
spellings of POSIX bases (D024). Do not edit tools/. When A has finished, run
`node --test tests/verification.test.mjs` once on this host, then report the counts and the diff
summary. The coordinator will run Linux (WSL) and the full check. Budget: about 15 tool calls.
