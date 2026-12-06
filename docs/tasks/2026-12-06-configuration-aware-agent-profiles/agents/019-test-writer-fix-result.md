Repair round 1 is done, and the scoped run passes: `node --test tests/profile-record.test.mjs tests/verification.test.mjs tests/dispatch-profile.test.mjs` gave 106 tests, 0 failures, exit 0. I ran it after A's `task-record.mjs` change for D-19/D-21 had landed. I did not run the full suite.

**Files changed**
- `tests/runtime-fixtures.mjs` (D-16): `createProject` now deletes `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` from the fixture environment. The explicit env-warning test in `tests/dispatch-profile.test.mjs` still injects them itself.
- `tests/verification.test.mjs` (D-17):
  - **Helper:** a new `codeOnly()` blanks comments and string/template literals.
  - **Guard:** for `dispatch-profile.mjs`, the AT-12 guard now rejects `\bprocess\s*\.` on that stripped source, in addition to the existing exec/spawn/fork rule.
  - **Self-test:** a new test shows that mentions in comments and literals pass and that real `process.env` and `process\n.env` fail. The guard passes on the current source.
  - **Limit:** `codeOnly()` doesn't treat regex literals specially, so a quote character inside one would desync it. Nothing in `dispatch-profile.mjs` does this today.
- `tests/profile-record.test.mjs`, 3 new tests:
  - **D-19:**
    - When the decision is `replacement-required`, a different reason, or the generated reason plus an edit, is rejected with `/generated reason/` and leaves the task unchanged. The generated reason is accepted and stored verbatim.
    - When the decision is `resume`, a replacement chosen for another reason accepts free text.
  - **D-21:** a duplicate dispatch ID reports `Duplicate dispatch ID`, and `mode: new` for an existing worker reports `Invalid worker creation/resume/replacement`. Neither output contains a profile-mismatch message.
