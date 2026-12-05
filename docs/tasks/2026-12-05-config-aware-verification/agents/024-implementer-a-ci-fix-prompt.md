# D024: implementer A (resume): hosted CI fix (K-8)

Hosted Linux CI failed `AC5/R3.8` in tests/verification.test.mjs: the doubled-backslash spelling of a
POSIX base (for example `\tmp\kordrun-runtime-x\project`) is not reported by the leak scan.
Evidence: evidence/012-ci-run-1.md; decision K-8 in decisions.md.

Fix in `tools/workflow/verification.mjs` `leakNeedles` only. For POSIX (non-Windows) bases, keep
the native form and add the single-backslash and doubled-backslash spellings
(`trimmed.replaceAll('/', '\')` and that with each `\` doubled). Keep them case-sensitive. Windows
handling stays unchanged. Keep `boundaryMatch` semantics, so `src/tmp/x` and `tests/tmpl` are still
not reported.

Scoped check: an inline `node -e` with `leakPointers`, using a fake POSIX root such as `/tmp/x/project`.
Check the native, `\tmp\x\project` and `\tmp\x\project` forms are reported, and `src/tmp/x` is not.
On this Windows host homedir/tmpdir are Windows paths, so pass the POSIX root explicitly. Do not edit
tests and do not run test files. Report the changed lines. Budget: about 8 tool calls.
