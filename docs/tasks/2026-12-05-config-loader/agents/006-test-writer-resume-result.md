# D006 test writer (resume) result (verbatim report)

---

D005/D006 test-writer report.

Result: 1 failing test remains, caused by the implementation (details below). Everything else passes.

FILES WRITTEN (all under C:/Users/mmiha/Programming/kordrun/tests/)
- config-fixtures.mjs (shared helpers, imports nothing from tools/)
- config-json.test.mjs (17 tests)
- config-loader.test.mjs (337 tests)
- config-contract.test.mjs (18 tests)
- package.test.mjs: additions only. `git diff` shows no removed lines. The packed-file list now includes the three modules, the defaults JSON, the schema and my four new test files. The existing install test also gets an offline import smoke. The smoke runs the installed loader against a fixture in a temp git repo with isolated git config (empty `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`). It covers one valid config (label `shared:<version>`, base `origin/main`) and one invalid config (exact unknown-key diagnostic).

LAST FOCUSED RUNS (I did not run `npm test` or `npm run check`)
- `node --test tests/config-json.test.mjs tests/config-contract.test.mjs`: 35 tests, 35 pass, 0 fail.
- `node --test tests/config-loader.test.mjs`: 337 tests, 335 pass, 1 fail, 1 skipped.
- `npm run test:package`: 1 test, 1 pass.

COVERAGE MAP (case ID to test)
- AC-1, interface and errors:
  - exports, `formatDiagnostic`, control-character escaping, argument TypeErrors (`ERR_KORDRUN_ARGUMENT`), relative root
  - git failure modes (`GIT_UNAVAILABLE`, `GIT_UNSAFE_REPOSITORY`, `NOT_REPOSITORY`, `ROOT_NOT_TOPLEVEL`, `GIT_FORBIDDEN`)
  - empty-PATH real adapter, junction-alias root, Windows case-insensitive toplevel
  - plain and frozen outputs, no input mutation, `process.env` and `process.platform` ignored
  - `DEFAULTS_INVALID` cases (bad JSON, bad schema, unsupported keyword, remote or dangling `$ref`)
  - the AC-1 static scan is in the contract file: process/homedir/globalThis/eval, `child_process` only inside `createGitAdapter`, imports, exact export list
- AC-2/3, file and parse:
  - D-05, `file.invalid` (not-regular and too-large), exactly 1 MiB loads, BOM/CRLF hashing
  - D-02/D-03/D-04/D-06 (parse cases, duplicates, pointer escaping)
  - R-01 to R-05, V-04, `__proto__`/constructor keys, unsupported platform with a missing file
- AC-4/5, schema and path rows:
  - V-03/V-05/V-06/V-10/V-11
  - S-01..S-11, K-04, G-01/G-02, O-02/O-04
  - P-01..P-10, including P-08 rule rows on both platforms and false-positive negatives
  - junction and file-symlink escapes, case mismatch, C-17
  - AC-4 keyword allowlist in the contract file
- AC-6/7/8, commands and drift:
  - C-01, C-01a, C-02, C-03, C-07, C-07b, C-08 to C-12, C-14
  - `resolveCommandArgv` and its TypeErrors
  - drift guards (profiles from plugin/agents frontmatter, the 11 schema `default` locations versus resolved values, `defaultMachineLocal` versus `defaultDataDir`), O-03
- AC-9, machine-local:
  - M-01 matrix over flag/env/file/default, M-02, M-03, M-04
  - P-11 and P-12 per platform and tier, O-01 golden, O-02
- AC-10/11, task layer and cross-field:
  - T-01 to T-11, L-01, L-02, L-04, X-01 to X-06
  - X-04 branch-refusal table, remote-HEAD warning, cascade rules
- AC-12 to AC-15:
  - D-01 and X-07 golden strings, ordering, determinism
  - K-01..K-03 credentials, D-07 redaction, F-18 forged lines
  - A-01..A-06 resolution and `sourceHash` vectors
  - V-01/V-02/V-07/V-09 examples
  - C-16 no-execution and allowlisted git, C-13 root with special characters
  - G-03 snapshot non-mutation with real git
  - real-git S-08/S-10, D-f remote HEAD, adapter allowlist
- AC-16 to AC-18, package.json and plugin: package.json (private, no deps, no lifecycle scripts, files/test script), no active `kordrun.config.json`, plugin artifact contains no loader files.
- AC-20: the pinned title and `$comment` substitute back to the provenance sha `be90dbae...`; examples hash equal to provenance; the base-commit check is skipped if 9fb106b is missing from the clone.
- AC-21: H-04 schema field set versus contract section 3, both directions, with a self-test that the guard detects drift.

FAILURE ATTRIBUTED TO THE IMPLEMENTATION (left failing on purpose)
- Test: `T-08 a launch-argument delivery_mode entry is refused with the must-contain phrase (task.source)`.
- The plan's must-contain table (003, T-08) requires the text `only local-commit, only from a user instruction`.
- tools/workflow/config-loader.mjs line 897 emits `delivery can be narrowed only to local-commit, only from a user instruction` for the `task.source` case, so the exact phrase is not a substring of it.
- The `task.value` case (line 961) contains the exact phrase, and that case passes.
- Fix is either rewording line 897 or a planner decision to relax the table.
- I did not weaken the assertion.

TEST BUGS FIXED THIS RESUME (my own errors, not findings)
- P-08b used `a:b/c`, which the schema's drive-letter pattern rejects; changed to `x/a:b`.
- C-11 pushed onto a frozen `argv`; now asserts it is frozen.
- P-11 env tier mixed Linux-style paths into Windows runs; valid values are now chosen per platform.
- C-16 used the invalid command ID `inCwd`; renamed.
- The plain-root name `repository` collided with `repository_slug`; renamed to `plainroot-canary`.

AMBIGUITY NOTED (not a failure)
- `resolution.sources[].label` for task files is the bare repository path (`docs/tasks/<id>/task.json`, `prompts/001.md`).
- Diagnostics use the `task:` prefix. The plan leaves the sources label form open.
- T-01 asserts the implemented behaviour. If the coordinator wants `task:`-prefixed source labels, change `recordSource` and `evidenceSource` in the test and the implementation together.

NOT COVERED, AND WHY
- The file-symlink escape case is skipped here because symlink creation gives EPERM without privileges; the test states that reason. Junction cases run.
- macOS case-insensitive root comparison, because the implementation infers it from `path.sep` and the plan covers only Windows and Linux.
- Real shell probes (AT-08, PowerShell/Git Bash argc tests), because they belong to separate acceptance work, not this task.
- The T-10 wording `reviewed change to shared defaults` is asserted only on `task.unknown-field`. For `task.cap-exceeded` I pinned the X-07 golden text, as the implementer report explains.

NOTES
- All five test files are free of raw control characters and U+2028/U+2029, and pass `node --check`.
- Scratch helpers live in the session scratchpad only.

---

Harness usage on completion (resume): reported in the coordinator's timing evidence.
