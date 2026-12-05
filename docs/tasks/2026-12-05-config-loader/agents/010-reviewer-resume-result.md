# D010 code reviewer (resume) result (verbatim report)

---

D008/D010 code review: config loader (snapshot 55e1926f…, base 9fb106b)

I only read code. I ran nothing and had no git or shell access. The check results below are the coordinator's, from evidence/003-local-verification.md: `npm run check` exited 0 on Windows with Node 26.13.1. 610 tests ran: 607 passed, 0 failed, 3 skipped. The plugin digest is unchanged (91de30a5…). Linux and Node 22 have not been run; that waits for remote CI.

Verdict: no blockers. Three major findings should be fixed before the PR is marked ready: F-1 and F-2 are redaction gaps against request item 6 and plan §5.3, and F-3 is a settled-interface violation. All three are small fixes.

## Findings

**F-1 (major) — credential-shaped project values reach `resolution` unredacted.**
- `tools/workflow/config-loader.mjs:1255`: `configured_profiles: toPlain(configured)` is not passed through `redactValue`. `resolution.effective` is redacted (:1237), but this member holds the raw project profiles.
- The model pattern allows `_ : / @ .`, so all of these are schema-valid models and get through verbatim:
  - `ghp_…` tokens
  - `github_pat_…` tokens
  - `AKIA…` keys
  - JWTs
  - URLs with credentials, such as `https://user:token@proxy/model`, a fairly plausible mistake
- The loader emits the K-02 warning for the value but still writes it into `resolution.configured_profiles`. That breaks contract §10 ("never enters the audit in clear text") and the K-01 rule that the value is absent from output.
- The same applies to:
  - `repository_slug` (:1249): the slug pattern accepts `owner/ghp_…`.
  - Task source labels and launch-argument `evidence` (:1244-1245, `applied_overrides`) when `tasks.root` itself is credential-shaped.
- Fix: use `redactValue(toPlain(configured))`, redact `repository_slug`, and redact or reject credential-shaped `tasks.root` before building labels. Add a test with a project `agents.profiles.planner.model` set to a credential sample, asserting it does not appear in `JSON.stringify(resolution)`.

**F-2 (major) — schema-valid strings are echoed in diagnostics without the credential check required by §5.3.**
- Plan §5.3 allows echoing paths, branches, prefixes and remotes only if they are not credential-shaped. These sites skip that check:
  - `ref.format` name and prefix (:527-528)
  - `path.case-mismatch`, `path.outside-repository`, `path.missing`, `path.not-file` (:545, :549, :553, :554)
  - `scratch.not-ignored` (:564)
  - resolved-cwd problem (:615)
  - `task.record` branch (:832)
  - `cross.bug-prefix` prefix (:1074-1075)
  - `git.remote-head-unknown` remote name (:1100-1101)
  - branch-refusal reasons (:1116, :1119)
  - `cross.scratch-in-root` (:1165)
- Example: a missing doc path `docs/ghp_<36 chars>.md` is printed in full.
- Separately, `knownText` (:1133-1134) lists every command key, including keys that failed `propertyNames`. A credential-shaped key such as `ghp_…` therefore appears in `expected: known ids: …` whenever an unknown reference also exists. The `schema.property-name` diagnostic redacts that same key.
- Fix: add one helper, `const echo = v => looksLikeCredential(v) ? '<redacted>' : v`, and use it at every echo site. Filter `known` with `ID_PATTERN.test(id)`. Add a test that a credential-shaped missing doc path and a credential-shaped invalid command key do not appear in diagnostics.

**F-3 (major) — configuration content can make `loadConfig` throw.**
- `gitAllowed` for check-ignore (:122-123) requires `^[^-/]`. A schema-valid `tasks.scratch_dir` that starts with `-` (for example `-scratch`) builds the probe at :562, and `guardGit` then throws `ERR_KORDRUN_GIT_FORBIDDEN` instead of returning a diagnostic.
- This breaks plan §4.3: thrown errors are for API misuse or the environment, "never configuration content". The probe is already preceded by `--`, so a leading `-` is safe for git.
- Fix: relax the regex to `^[^/\0][^\0]*\/kordrun-probe$`, or prefix the probe with `./`. Add a regression test.

**F-4 (minor) — unexpected filesystem errors throw.**
- `walkPath` rethrows every `readdirSync` error except ENOENT/ENOTDIR (:281-284), so ELOOP from a symlink loop in a middle segment, or EACCES, escapes as a raw fs error.
- Fix: map these to a path diagnostic, or treat ELOOP as missing/outside.

**F-5 (minor) — dangling links are not checked for containment.**
- If the realpath call fails, the walk returns `missing` (:289-294). `tasks.root` and `scratch_dir` (need `none`) therefore accept a dangling link whose target lies outside the worktree. Contract §2 says real paths must stay inside. The implementer already reported this gap.
- Fix: for a link entry, `readlinkSync` and resolve the target against its parent before `inside()`, or reject unresolvable links in these two fields.

**F-6 (minor) — the batch-target check can be bypassed.**
- The extension test (:641-644) uses the raw a0 basename. Win32 path normalisation strips trailing dots and spaces, so `run.bat.` or `npm.cmd ` runs as a batch file but escapes the metacharacter rule. This applies both at load and to `resolveCommandArgv` extra arguments.
- Fix: strip trailing `.` and spaces from the basename before taking the extension.

**F-7 (minor) — cascade suppression gap.**
- `projectOr` (:1041-1045) falls back to the shared value when `valueAt` is undefined, without checking whether an ancestor failed its type check. Example: with `tasks.branch_prefixes: 5` and a bug task on `fix/x`, a spurious `cross.bug-prefix` is emitted against the shared `bug/`. This breaks the plan rule that a rule runs only if its operands passed their own checks. The result is extra diagnostics only; no usable configuration comes out.
- Fix: compute `valid` with `!isInvalid(state, pointer)` in both branches.

**F-8 (minor) — the default git adapter inherits git variables from the host environment.**
- `{ ...env }` from `process.env` (:134) passes through `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_CONFIG_PARAMETERS` and similar.
- Git hooks set `GIT_DIR`. Inside a hook, `rev-parse --show-toplevel` with `GIT_DIR` set reports the cwd, so a non-repository root can pass the toplevel check, and ignore rules come from another repository.
- Fix: delete `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY` and `GIT_CONFIG_PARAMETERS` from `childEnv`.

**F-9 (minor, unconfirmed) — Windows may run a `git.exe` from the repository root.**
- `spawnSync('git', …, { cwd: rootReal })` (:137). To my knowledge, libuv on Windows searches the child's cwd before PATH unless `NoDefaultCurrentDirectoryInExePath` is set. If so, a `git.exe` or `git.com` at the consuming repository root would run during loading.
- `start-task.mjs:12` has the same pattern, so this is not a regression. It does weaken the "loading never executes repository content" claim on Windows.
- Fix: resolve git's absolute path from PATH without the cwd, or document the limitation. I could not confirm the libuv behaviour by running anything.

**F-10 (minor) — a drive-less root on Windows depends on the process cwd.**
- `isAbsolute` (:233) accepts `\repo`, which then resolves against the current drive of the process cwd. That contradicts AC-1, which says project location is never derived from `process.cwd()`.
- Fix: on win32 hosts, require a drive letter or UNC path (`path.resolve(root) === path.normalize(root)` or the `nativeAbsolute` rule).

**F-11 (minor) — `tasks.root` or `scratch_dir` that is an existing file is accepted.**
- :559-560 check these with need `none`. A task path under such a root then fails only as "task.json is missing".
- Fix: if the path exists, require a directory (`path.not-directory`).

**F-12 (minor, tests) — some assertions are weaker than their test names.**
- C-16 (`tests/config-loader.test.mjs:2113-2125`): the marker filename is relative, and only `ROOT` and `ROOT/apps/mobile` are checked. Execution in any other cwd, such as the Kordrun repository, would go unnoticed. Use an absolute marker path in a temporary directory.
- `:1784`: `assert.ok(d.related.length >= 0)` is vacuous.
- `:226`: the name says "nor reads process state", but the test only checks frozen inputs; process state is covered at :236.
- `tests/config-json.test.mjs:131`: the name promises whitespace-only input, but only the empty string is asserted.

**F-13 (nit) — invisible literal U+FEFF in source.**
- Found at `config-json.mjs:158`, `tests/config-json.test.mjs:23,123` and `tests/config-loader.test.mjs:2015-2017`. Write it as `'\uFEFF'`, so an editor or formatter that strips it cannot silently change behaviour.

**F-14 (nit) — pathological inputs are slow.**
- `uniqueItems` is O(n²) (`config-schema.mjs:320-326`).
- Each protected branch spawns one git process (`config-loader.mjs:513-531`).
- A 1 MiB file can therefore take minutes. Use a Set for primitive items, and optionally cap list lengths.

**F-15 (nit) — oracle and documentation dependencies.**
- K-03 in the oracle says a credential in an override value gives a "warning". The loader redacts it but emits no warning; plan AC-13 does not require one. The docs should record this as a deviation, or a warning should be added.
- The schema root `$comment` (schema:3) cites `docs/CONFIG_LOADER.md`, which does not exist yet. The D009 docs must land it before commit.
- T-10 "use five agents" uses the X-07 / example (c) golden fix text rather than "reviewed change to shared defaults". This is deliberate and acceptable, but should be listed as a deviation in the docs.

**F-16 (nit) — G-01b fix text.**
- An unknown `commands.<id>.allowed_tools` key gets the generic fix. G-01's "configuration grants no permission" is applied only at `/permissions` (`config-schema.mjs:201-207`). The must-contain table does not require it.

## Acceptance criteria
- **Met (by reading, consistent with the passing local run):**
  - AC-2, AC-3, AC-4, AC-6, AC-8, AC-9, AC-10, AC-11.
  - AC-20 and AC-21 (contract tests).
  - AC-16: the package test with offline install and installed-loader smoke passed in the coordinator's run; `private: true`, no dependencies, no lifecycle scripts.
  - AC-17: the plugin artifact contains only `plugin/**` and the 7 runtime files (`scripts/plugin-package.mjs:11,41-45`), none of which changed, and the coordinator measured an unchanged digest.
- **Met with minor gaps:**
  - AC-5 (F-5, F-11).
  - AC-7 (F-6).
  - AC-15: examples, C-13, G-03 and the allowlist are covered; the C-16 test is weak (F-12).
- **Partially unmet:**
  - AC-1: interface, coded errors, static scan, plain and frozen outputs are met; the thrown-error contract is broken by F-3, and see F-10.
  - AC-12: format, ordering, golden strings, escaping and determinism are met; §5.3 echo redaction is not (F-2).
  - AC-13 and AC-14: the redaction invariant fails for `configured_profiles` and `repository_slug` (F-1). The other A-xx shapes are met.
- **Not verifiable from reading:**
  - AC-18: Linux and Windows CI on the PR head. The local test-script inclusion is met.
  - AC-19: documentation not applied yet.
  - Cross-host byte identity in AC-12, until the Linux CI run.

I found no path to a usable partial configuration: every failure returns `config: null` and `resolution: null`, and `resolveCommandArgv` requires a config from a successful load. I found no configured-command execution and no repository writes. `process.env`, `process.platform`, `cwd` and `homedir` are not read outside the default adapter (static scan plus reading). No scope creep beyond extra internal helper exports.

## Not reviewed
- The byte-level base→head diff of `package.json` and `tests/package.test.mjs`. I had no git access; the current content is consistent with additions only.
- The raw log `evidence/002-full-check.log`.
- `audit-store.mjs` `defaultDataDir` parity code; I relied on the drift test.
- Every VALIDATION_CASES row; I sampled the must-contain table against the tests.
- Behaviour on Linux and Node 22.

Key files:
- C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs
- C:/Users/mmiha/Programming/kordrun/tools/workflow/config-schema.mjs
- C:/Users/mmiha/Programming/kordrun/tools/workflow/config-json.mjs
- C:/Users/mmiha/Programming/kordrun/tests/config-loader.test.mjs
