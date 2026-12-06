Repair round 1 is complete, and nothing further is outstanding. `node --test tests/profile-record.test.mjs tests/verification.test.mjs tests/dispatch-profile.test.mjs` gave 106 tests, 0 failures, exit 0, run after A's D-19/D-21 change landed in `tools/workflow/task-record.mjs`.

Changes by decision:
- **D-16:** `tests/runtime-fixtures.mjs` no longer passes `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL` or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` from the caller's environment. The explicit env-warning test still injects them itself.
- **D-17:** the AT-12 guard in `tests/verification.test.mjs` now rejects `\bprocess\s*\.` in `dispatch-profile.mjs` after stripping comments and string/template literals. It passes on the current source. The stripping doesn't treat regex literals specially, so a quote inside one would desync it; nothing in `dispatch-profile.mjs` does that today.
- **D-19 (in `tests/profile-record.test.mjs`):**
  - A required replacement with a different reason is rejected, and the generated reason is accepted.
  - A replacement chosen for another reason accepts free text.
- **D-21 (in `tests/profile-record.test.mjs`):** a duplicate dispatch ID and `mode: new` for an existing worker now report the structural error, not a profile mismatch.

I did not run the full suite.

Files are in `c:\Users\mmiha\Programming\kordrun\tests`:
- `runtime-fixtures.mjs`
- `verification.test.mjs`
- `profile-record.test.mjs`
