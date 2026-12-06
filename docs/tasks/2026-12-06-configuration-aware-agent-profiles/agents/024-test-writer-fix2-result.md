Repair round 2 is done. I ran `node --test tests/verification.test.mjs`: 40 tests, 0 failures, exit 0. The only file I changed is `tests/verification.test.mjs`.

- **`codeOnly()`:** expressions inside `${...}` in template literals now stay as code instead of being blanked. They are scanned recursively, with nested braces tracked. Comments, string text and template text are still blanked. The header comment now says that regex literals are not handled as a special case.
- **Guard:** the `dispatch-profile.mjs` check now rejects `\bprocess\b` in the stripped source, where it used to reject only `process.`. The current `dispatch-profile.mjs` passes.
- **Self-test:** these cases now pass the guard, because each is a mention, not a use:
  - `process` in a line comment;
  - in a block comment;
  - in a single- or double-quoted string;
  - in plain template text, including `` `the process is {not code}` ``.

  These cases are rejected as executable uses:
  - `process.env.X`;
  - `process`, then a newline, then `.env`;
  - `` `${process.env.X}` ``;
  - `` `${ {k:1}.k + process.pid }` `` (a nested brace inside the substitution);
  - `process['env']`;
  - `globalThis.process`;
  - `const { process: p } = globalThis`.
