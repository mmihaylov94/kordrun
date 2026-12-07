<!-- Coordinator note: the test-writer's final report for the resumed assignment, as returned. -->

All scoped tests pass on Windows with no skips, and I found no implementation defects. Both runs had `CLAUDE_CONFIG_DIR` unset. Nothing else was run, including `npm run check`, so Linux and the hosted CI are untested.

| Command | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs` | 62 | 62 | 0 | 0 |
| `npm run test:package` | 1 | 1 | 0 | 0 |

Node was v26.13.1. The link and junction cases ran (live and dangling at the target, symlinked source, linked artifact folder) because this host can create them. Skip-with-reason is in place for hosts that cannot.

**Edits since my first report:** I only changed `tests/plugin-install.test.mjs`. Following S-01 to S-04, I replaced each reason set with the single reason the implementation uses, so the earlier failures-to-be did not occur. The recovery pointer check stays.

| Case | Asserted reason |
| --- | --- |
| Unowned dot file | `unowned-files` |
| Manifest or version-suffix mismatch | `identity-mismatch` |
| Listed off-allowlist file (credentials, dot-segment, extra runtime module, `settings.local.json`) | `artifact-invalid` |
| Stored CRLF or BOM with patched hash | `identity-mismatch` |
| Linked artifact folder | `artifact-invalid` |
| Link member inside an artifact | `unowned-files` |
| Unsafe-name unowned file | `unowned-files` |
| Hostile record version | `identity-mismatch` |
| Non-object record | `metadata-invalid` |
| Build refusal of a symlinked source | `unlisted-source` |

The tests only assert the S-04 `unexpected` form implicitly: the missing-folder check expects a typed line with no `ENOENT`, no path and no stack. No test triggers the `unexpected` form itself.

Files:
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`
