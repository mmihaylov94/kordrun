# D012 test writer (repair round 1) result (verbatim report)

---

D012 report: the repair-round regression tests are written. The last focused run had 4 failures, all in code the implementer (D011) has not finished.

Last focused run, once near the end: `node --test tests/config-json.test.mjs tests/config-loader.test.mjs tests/config-contract.test.mjs`
- 393 tests, 387 pass, 4 fail, 2 skipped. I did not re-run `tests/package.test.mjs` (the only change there is the earlier additions). I did not run `npm test` or `npm run check`.
- Skipped:
  - The earlier file-symlink case, which needs symlink privileges (EPERM).
  - New F-4, the symlink loop. Creating the loop needs a directory symlink, which gives EPERM on this Windows host. Junctions cannot loop, so there is no Windows alternative.

Failures I attribute to unfinished implementation. I did not weaken any of them.
- F-1, three tests:
  - `F-1 credential-shaped model names never reach the resolution`. A `ghp_` model still appears in the resolution (`configured_profiles` is not redacted).
  - `F-1 a credential-shaped repository slug is redacted in resolution.repository_slug`. The slug is still unredacted.
  - `F-1 a credential-shaped tasks.root never reaches source labels, evidence or applied_overrides`. A task with a credential-shaped `tasks.root` and a user-instruction override still fails. The loader reports "evidence must be an existing UTF-8 file ... under <redacted>" even though the file exists. The disposition says to redact labels and evidence and load, so I expect `ok: true`.
- F-16: `G-01b command key allowed_tools`. The unknown-key message for `/commands/<id>/allowed_tools` does not contain "configuration grants no permission". I added that assertion to the existing G-01b row.

Regressions already passing against the current code, so F-2, F-3, F-5, F-6, F-7, F-8, F-10, F-11 and F-12 are done unless the implementer's final code changes them:
- F-2 (11 tests):
  - A credential-shaped value is not echoed at seven sites: missing doc path, `default_branch` and `protected_branches` ref.format, scratch.not-ignored, scratch-in-root, a nonexistent command cwd.
  - Task-layer echoes (bug prefix, remote, branch refusal, record branch) are redacted.
  - "known ids" lists only schema-valid IDs, never the credential-shaped or "Bad Key" keys.
- F-3: two tests. With fake git, a `-scratch` scratch_dir gives a diagnostic or loads and never throws; the probe stays behind `--` and on the allowlist. With real git in an isolated repo, `-scratch` is judged by the repository ignore rules.
- F-4: symlink-loop test as above (skipped here). The EACCES case is not portable and is not tested.
- F-5: a dangling junction or symlink as the last or a middle segment of `tasks.root` or `scratch_dir` is rejected with a `path.*` code other than `path.missing`.
- F-6: `run.bat.`, `npm.cmd `, `./run.cmd. ` and `x/RUN.BAT. .` give `arg.batch-metachar` at load time. The same targets are refused with extra arguments in `resolveCommandArgv`, and linux has no batch rule.
- F-7: `branch_prefixes` set to 5, `{bug: 5}` or `{bug: 'bug'}` with a bug task on `fix/x` reports the real schema error and no `cross.bug-prefix`.
- F-8: a real repo with an adapter whose env has `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_COMMON_DIR` pointing at another repo. A non-repository root throws `ERR_KORDRUN_NOT_REPOSITORY`, and the real repo loads with its own ignore rules.
- F-10: `\repo`, `/repo`, `C:relative` and a drive-relative form throw `ERR_KORDRUN_ROOT_NOT_ABSOLUTE` with git never called. This test skips off Windows.
- F-11: `tasks.root` and `scratch_dir` that are files give `path.not-directory`. Missing and real directories still load.

Existing-test fixes:
- F-12:
  - C-16 now uses an absolute marker in a temp directory and also checks ROOT, `apps/mobile`, the cwd and the repo.
  - The vacuous `d.related.length >= 0` assertion became `Array.isArray`.
  - The "nor reads process state" test name now matches what it asserts.
  - The D-02 whitespace test now asserts the end-of-whitespace line, column and offset for `'  '`, `'\n\n  \t'` and `'\r\n'`.
- F-13: every literal U+FEFF in `tests/config-json.test.mjs` and `tests/config-loader.test.mjs` is now the escape `\uFEFF`. I scanned all my test files for raw control characters and U+2028/U+2029 and found none.
- Fixing the C-16 script exposed a test bug of mine: Windows rejects `"` in argv, so the marker path is now single-quoted.

Files changed, all test files I own:
- `C:/Users/mmiha/Programming/kordrun/tests/config-loader.test.mjs`
- `C:/Users/mmiha/Programming/kordrun/tests/config-json.test.mjs`
