<!-- Coordinator note: actual final report of D024 (runtime a0f860c0249e6208a), copied from the
task notification; no change. -->

The leak scan now reports the single-backslash and doubled-backslash spellings of a POSIX base, which is what the hosted Linux run failed on. My inline check with a fake POSIX root shows all three spellings reported and the relative paths still ignored.

**Changed lines** (`tools/workflow/verification.mjs`, `leakNeedles`, the non-Windows branch). The one-line POSIX branch became:
```js
if (!windows) {
  // POSIX bases: native, single-backslash and doubled-backslash spellings, case-sensitive.
  const back = trimmed.replaceAll('/', '\');
  for (const form of new Set([trimmed, back, back.replaceAll('\', '\\')])) needles.push({ text: form, insensitive: false });
  continue;
}
```
Windows handling and `boundaryMatch` are unchanged.

**Scoped check** (`node --check` passes; `.kordrun/a-k8.mjs` calls `leakPointers` with root `/tmp/x/project`):
- **Reported:**
  - the native form, `/tmp/x/project/src`
  - the single-backslash form, `\tmp\x\project\src`
  - the doubled-backslash form, `\tmp\x\project`
- **Not reported:**
  - the uppercased backslash form (matching stays case-sensitive)
  - `src/tmp/x`
  - `tests/tmpl`
  - a relative `a\tmpl`-style string

I did not edit or run any test files.
