The RED run on the unfixed loader gives 12 failing FU tests, as intended. Of the 13 failures, 12 are FU tests that fail for the expected reason. The 13th is the extended S-08/S-10 real-git test, which is also a required RED. The other 9 FU tests (locks) pass. The total is 380 tests: 365 pass, 13 fail, 2 skipped. I did not run `npm run check`, and I did not edit the loader or any doc.

## Changed files
- `c:\Users\mmiha\Programming\kordrun\tests\config-loader.test.mjs`: 21 new `FU-` tests appended at the end. Existing test S-08/S-10 (near L2194) is extended with the real-git `base_ref` agreement row. No existing assertion was weakened.
- `c:\Users\mmiha\Programming\kordrun\tests\config-fixtures.mjs` is unchanged. `refNameValid` already agrees with git for every new input (`HEAD`, `v1.2.3`, a 40-hex SHA, `refs/remotes/origin/feat/x`, `origin/invalid.lock`, `refs/heads/feat/x.lock`).
- The full log is in `c:\Users\mmiha\Programming\kordrun\.kordrun\fu-red.log` (git-ignored).

## RED results
Junctions were created without EPERM on this Windows host, so no link test was skipped.

| Test | Actual failure on the unfixed loader |
|---|---|
| FU-AC-1, FU-AC-2, FU-AC-3 | The loader returns `ok:true`, so no `cross.scratch-in-root` with `detail: 'resolved'` is reported. |
| FU-AC-5 (ancestor file, both fields, deeper paths) | The loader returns `ok:true`. |
| FU-AC-5 (suppression) | The loader finds no `path.not-directory`/`ancestor`. It reports only the lexical `cross.scratch-in-root`. |
| FU-AC-8 (new mode) | The loader returns `ok:true` for `origin/invalid.lock`. |
| FU-AC-8 (every mode) | The loader returns `ok:true` for existing-local `refs/heads/feat/x.lock`. |
| FU-AC-9 | The loader returns `ok:true`. There is no `git.unverifiable` at `/base_ref`. |
| FU-AC-11 | The `check-ref-format refs/heads/origin/fu-base-probe` call count is 0 instead of 1. The recorded calls are rev-parse, `check-ref-format refs/heads/main`, `check-ref-format refs/heads/feat/fu-allowlist` and symbolic-ref. |
| FU F-4, ancestor file name | The loader returns `ok:true`, so there is no diagnostic to check for redaction. |
| FU F-4, resolved alias | The loader returns `ok:true`, so there is no diagnostic to check for redaction. |
| FU F-4, `base_ref` `<cred>.lock` | The loader returns `ok:true`, so there is no diagnostic to check for redaction. |
| S-08/S-10 real-git row | `base_ref origin/invalid.lock` is accepted by the loader (`true !== false`). |

The F-4 tests fail on "expected failure", not on a leak, because the unfixed loader emits no diagnostic to leak from. They assert that `<redacted>` appears and the credential never does.

## Locks that pass before the fix
- FU-AC-3: a lexical match through a root alias keeps `detail: null` and the existing text.
- FU-AC-4: aliases to a sibling, to a parent, or to an unrelated directory are accepted.
- FU-AC-4: `escape-dir/secret.md/tasks`, `escape-dir/secret.md/s` and `escape-dir/secret.md` stay `path.outside-repository` for both fields.
- FU-AC-4 (F-2a): case-variant missing paths without links are accepted.
- FU-AC-4: the lexical scratch-in-root rule is unchanged.
- FU-AC-5: the direct case (`afile.txt`) keeps `detail: null` and its text.
- FU-AC-6: absent directories with valid ancestors are accepted for both fields.
- FU-AC-7: a file ancestor under a docs path, a procedure path or a command `cwd` stays `path.missing`.
- FU-AC-10: all seven accepted bases give `config.task.base` equal to the value for new tasks and `null` for existing-local and existing-remote.

The two skips are existing tests, not mine: the P-10 file-symlink test and the F-4 symlink-loop test, both EPERM on this host.

## Interface notes
- **Suppression:** the FU-AC-5 suppression test asserts that a path error on either field suppresses `cross.scratch-in-root`. Revision 4 says this ("any path error suppresses it as today") but spells it out nowhere else. It assumes `add()` marks the pointer invalid.
- **FU-AC-9:** the project sets `tasks.new_task.base: 'origin/main'`, so the "none at `/tasks/new_task/base`" assertion is not vacuous. It also asserts no `task.record` for that ref, since a 128 status is not a format verdict.
- **FU-AC-11:** the allowed subcommand set is asserted as `check-ref-format`, `rev-parse` and `symbolic-ref`. A minimal config has no scratch directory, so there is no `check-ignore` call.
- **FU-AC-2 and FU-AC-3:** the resolved-detail tests assert the exact problem text, the expected and fix text, a `related` entry pointing at `/tasks/root`, and exactly one scratch-in-root diagnostic.
- **FU-AC-4:** I also locked that an alias to the parent of the root (`parent-alias` → `docs`) is accepted. This is because the rule only flags a scratch directory that is equal to or inside the root.
