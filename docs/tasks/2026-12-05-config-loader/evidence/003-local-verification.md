# Local verification — stable snapshot 1

Runner: coordinator (sole check runner for the verification wave; no writer active).
Snapshot: fingerprint `55e1926f3ebcf27f887482455182528cb5177f38e3c0836a482bff9c67e1461f`
(manifest [001-content.json](001-content.json)); `fingerprint --compare` after the run: unchanged (exit 0).

## Full check

- Command: `npm run check` (= `npm run validate && npm test`), cwd `C:/Users/mmiha/Programming/kordrun`.
- Environment: Windows 11 (win32), Node v26.13.1, npm 11.20.0, git 2.45.1.windows.1, Git Bash shell.
  CI uses Node 22 on ubuntu-24.04 and windows-2025; this local run does not establish Node 22 or Linux results.
- Time (process clock, UTC): start 2026-12-05T12:22:55Z, end 2026-12-05T12:25:44Z.
- Exit status: 0. validate: "Workflow definitions and required files are valid" (log).
- npm test: tests 610, pass 607, fail 0, cancelled 0, skipped 3, todo 0 (duration_ms 165477).
- Skips (all privilege/filesystem limits of this Windows account, stated in the tests):
  - `P-10 a file symlink leaving the repository is path.outside-repository` (EPERM creating symlinks)
  - `[efficiency] manifests detect executable-mode changes…` (pre-existing; Windows modes)
  - `[efficiency] manifests retain symlink target/type…` (pre-existing; symlink privilege)
- Coverage: all test files in the `test` script, including the new tests/config-json.test.mjs,
  tests/config-loader.test.mjs, tests/config-contract.test.mjs and the extended tests/package.test.mjs
  (npm pack offline + isolated offline install + installed-loader smoke). Raw log: [002-full-check.log](002-full-check.log).

## Plugin artifact invariance (AC-17)

- Command: `node scripts/plugin-package.mjs build` (after the full check; output under ignored dist/).
- Result digest `91de30a5f6cc2cc0be9e446d6427bf7bb2c7b43a96ac2a0b43a6538c4bed268a`, version
  `0.2.0-dev.0.91de30a5f6cc` — equal to the installed runtime artifact recorded in task.json. The installed
  plugin therefore remains a matching artifact.

## Limitations

- Documentation is not yet applied; prose changes after this snapshot will be compared by manifest and the
  affected checks (tests/config-contract.test.mjs reads the contract; package test packs docs/*.md) rerun.
- Linux behaviour and Node 22 are verified only by remote CI on the PR head.
