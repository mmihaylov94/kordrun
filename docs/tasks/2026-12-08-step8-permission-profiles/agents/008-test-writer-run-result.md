# D008 result: test writer run (kordrun:test-writer, resumed, verbatim report)

Of the 199 tests in the five runs, 197 pass, 1 fails, and 3 skip. The failure is an implementation defect. I did not run the full `npm test`.

## Results
| Command | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `tests/permission-profile.test.mjs` and `tests/permissions-settings.test.mjs` | 92 | 89 | 0 | 3 |
| `tests/kordrun-permissions.test.mjs` | 38 | 37 | 1 | 0 |
| `tests/kordrun-cli.test.mjs` | 30 | 30 | 0 | 0 |
| `npm run test:package` | 2 | 2 | 0 | 0 |

Skips on this Windows host, each with its reason in the test:
- The POSIX case-sensitivity test, because POSIX file names are case-sensitive and Windows is covered by its own test.
- The POSIX mode-bit test, because Windows has no mode bits.
- The file-symlink refusal test, because creating a file symlink gave EPERM here. The junction test for the record key did run and pass.

## The one failure: implementation defect
Test: `criterion 13: preview --remove and remove carry the same details.permissions shape (profile and managed included)` in `tests/kordrun-permissions.test.mjs`.

```
TypeError: Cannot read properties of null (reading 'version')   (tests/kordrun-permissions.test.mjs:706)
```

For `preview --remove` and `remove`, `details.permissions.profile` and `details.permissions.managed` come back `null`. Plan section 2.2 gives both as objects for every action. This is your finding 1, and I left the assertion as the plan states it. The implementer needs to fix it.

## Test bugs I fixed
- **`box.remove` threw synchronously.** `removePermissions` is synchronous, so it threw before `assert.rejects` could catch it. I made `box.remove` async. This fixed 6 engine tests (remove race, remove crash cases, and two M3 cases).
- **Missing-folder test called `recordPathFor` early.** `recordPathFor` throws `settings-dir-missing` itself for a missing folder. The test now asserts that throw, then passes a dummy record path to `applyPermissions`.
- **`previewPermissions` secret check.** The check serialized the internal `plan.nextSettings`, which holds the settings content and is never printed by the CLI. It now checks the summary without that field.
- **Packaging checks.** The packing and tarball checks rejected `templates/dayflow/.claude/settings.json`, which has always shipped and is inactive. Both checks now allow exactly that path and still reject any other settings file.

The other assertions are unchanged. Your finding 5 (an invalid record for the current target listed in `other_records`) is not asserted either way, so it does not show up as a failure. Win32 registry behaviour is covered only at engine level with a stub in the `kordrun-registry:1` format. The CLI tests run with platform `linux` and an `exec` that throws if called.

## Final state of my files
- `c:\Users\mmiha\Programming\kordrun\tests\permission-profile.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\permissions-settings.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-permissions.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs` (one added assertion line)
