# D003 planner (resume) result (verbatim report)

---

# D003 planner report: plan revision 3 for 2026-12-05-config-loader

**Status:** This is plan revision 3, written as a delta against my D001 draft. Changed sections are replaced in full. Sections marked "unchanged" stay as in D001. The settled interface (section 4) is given in full. I did not edit any files.

**Inputs read (delta only):**
- agents/003-planner-resume-prompt.md
- agents/002-critic-result.md
- reviews/001-plan-dispositions.md
- The Q1 answer: edit only the schema's `title` and root `$comment`.

**Dispositions:** I adopted every disposition. Four points need the coordinator's attention (section A at the end):
- **Example (i) contradicts §8.** The contract's worked example (i) does not follow the §8 diagnostic format. I propose to normalise it.
- **D-05 fix text.** Removing `projectFile` (F-7) makes the oracle's "or set its name" impossible.
- **P-10 case-only paths.** The oracle's single "resolves outside the repository" wording does not fit case-only mismatches. I propose a separate code.
- **F-4 pin mechanism.** The dispositions describe a pinned check. I give a concrete method that works against the provenance hash.

---

## 1. Goal — unchanged
## 2. Exclusions — unchanged. One addition: no `projectFile` override (F-7).

## 3. Decisions (replaces D001 §3)

- **D-a. Plugin artifact.** Unchanged: the plugin artifact is not changed.
  - Added (F-19): the shipped plugin text is now stale in three places: `plugin-runtime.mjs:2`, `plugin-runtime.mjs:72` ("implement the configuration loader…"), and `plugin/docs/WORKFLOW.md:4-5`.
  - This is deliberate. Editing them would change the plugin digest (AC-17).
  - It is recorded as a known limitation in docs/CONFIG_LOADER.md.

- **D-b. Schema validator.** It is a hand-written subset validator, as before.
  - **Supported keywords:** `type`, `properties`, `additionalProperties`, `required`, `enum`, `const`, `pattern` (with the `u` flag; the critic confirmed all patterns compile), `minLength`, `minItems`, `uniqueItems`, `items`, `minimum`, `maximum`, `anyOf`, `$ref` (local `#/$defs/...` only), and `propertyNames`.
  - **Container:** `$defs`.
  - **Ignored annotations:** `$schema`, `$comment`, `title`, `default`. The loader never reads `default`.
  - **Anything else** throws, so the validator fails closed.
  - **`relativePath` failures and `cwd` `anyOf` failures** go through a path-defect classifier (§5.2), never a generic message.
  - **`propertyNames` failures** use the code `schema.property-name`.

- **D-c. Shared defaults.**
  - The authoritative file is still `tools/workflow/config-defaults.v1.json`. Its content is unchanged from D001 §6.
  - Project-only structural defaults are constants in the loader: `commands {}`, `verification.rules []`, `manual_acceptance []`, `docs []`, `cwd "."`, `extra_args false`, `ci` none.
  - **Drift oracles (F-6, F-16):**
    - The profiles must equal the `plugin/agents/*.md` frontmatter. This is the only profile oracle; `validate.mjs` is not used.
    - The limits must equal the schema `maximum` values.
    - Every schema `default` value must equal the resolved value for the minimal V-03 configuration. The schema locations are lines 31, 36, 53-54, 78, 106, 111, 140-141, 156 and 203. `tasks.new_task.base` is derived as `<remote>/<default_branch>`.

- **D-d. Platform.** Unchanged.

- **D-e. Repository root (F-11).**
  - `repositoryRoot` must be absolute.
  - `realpathSync.native(repositoryRoot)` must equal `realpathSync.native` of the trimmed stdout of `git rev-parse --show-toplevel`.
  - On Windows the comparison is case-insensitive, as in audit-store.mjs:24-39.
  - Each failure mode throws a distinct error (§4.3).

- **D-f. Git (F-11, F-21).**
  - The loader checks every call against the allowlist before invoking the adapter, so fake adapters are held to the same rules.
  - The allowlist is unchanged:
    - `rev-parse --show-toplevel`
    - `check-ref-format refs/heads/<name>`
    - `check-ignore --quiet --no-index -- <dir>/kordrun-probe`
    - `symbolic-ref --quiet refs/remotes/<remote>/HEAD`, only when a task is given
  - `createGitAdapter({ env })` builds the real adapter. It sets `GIT_OPTIONAL_LOCKS=0` and `GIT_TERMINAL_PROMPT=0`.
  - The default adapter is `createGitAdapter({ env: process.env })`. This is the only place that reads `process.env`.
  - Tests use a recording fake git for table-driven cases.
  - Integration tests use real repositories with `createGitAdapter({ env: { ...process.env, GIT_CONFIG_GLOBAL: <empty temp file>, GIT_CONFIG_NOSYSTEM: '1' } })`. These cover both examples, containment, check-ignore, the C-13 root and the package smoke test.
  - The remote-HEAD warning is unchanged.

- **D-g. Machine-local (F-9, F-10, F-12).**
  - **Defaults helper.** `defaultMachineLocal({ platform, env, home })` is a local pure function. All three arguments are required, otherwise it throws a TypeError. `windows` maps to `win32`.
    - It returns only `/machine/audit_data_dir`.
    - A drift test compares it with `audit-store.mjs` `defaultDataDir`; the test may import audit-store, the config modules may not.
    - The config modules import nothing from audit-store, agent-audit or collector.
  - **Errors, never last-wins:**
    - `null`, or any non-string value, in a flag, env, file or default tier.
    - Two file entries with the same pointer: `machine.duplicate`, reported at the second entry.
    - An entry whose `pointer` is not a string, or not valid RFC 6901 (a bad `~` escape, or a missing leading `/`): `machine.malformed`.
  - **Programming misuse throws a TypeError:**
    - Unknown flag names (only `--data-dir` and `--install-dir` exist).
    - A `defaults` key other than the three `/machine/*` pointers.
    - Non-object `flags`, `env`, `file` or `defaults`.
  - **Tier records.** Values from the `default` tier appear only in `resolution.sources`, never in `applied_overrides`, so T-01 and example (a) give `[]`. Values from the flag, env and file tiers are applied overrides, as in examples (e) and (k).

- **D-h. Task source of truth (F-1; replaces D001 D-h).**
  - **Source.** When `task` is given, `workflow`, `branch`, `branch_mode` and `base_ref` always come from `<task.path>/task.json`.
    - These four fields plus `id` are required.
    - `id` must equal the directory name. `workflow` must be `feature` or `bug`. `branch` must match the branch pattern. `branch_mode` must be `new`, `existing-local` or `existing-remote`.
    - Failures are `task.record` errors at `task:<task.path>/task.json:/<field>`.
    - X-02 and X-04 always apply to these recorded values.
  - **Launch-argument entries.** `/task/workflow`, `/task/branch` and `/task/base` entries only mark which recorded values came from launch arguments.
    - Their value must equal the recorded value: `workflow`, `branch`, and `base_ref` when `branch_mode` is `new`. Otherwise the error is `task.evidence-mismatch`.
    - **X-03.** It fires whenever a `/task/base` entry exists and `branch_mode` is not `new`, independent of the base consistency check. Base consistency is checked only when `branch_mode` is `new`.
  - **Labels.** When a recorded value has a launch-argument entry, its label is `task:launch-argument`. Otherwise the label is `task:<task.path>/task.json`.
  - **`config.task.base`** is `base_ref` when `branch_mode` is `new`, else null.
  - **No `task`.** `workflow`, `branch` and `base` are null, `delivery_mode` is `pull-request` and `extra_verification` is `[]`. X-02, X-03 and X-04 are skipped, and the remote HEAD is never queried.
  - **Fixed fields.** A `user-instruction` entry for `/task/branch`, `/task/base` or `/task/workflow`, or a second entry for any of them, is `task.fixed-field` with the L-01 text.
  - **Evidence rules (unchanged).** Launch-argument evidence must be `<task.path>/task.json`. User-instruction evidence must be an existing, contained regular file in the task directory, excluding `task.json`, `status.md`, `agents/execution.md` and `records/**`.
  - **Recorded fields.** `resolution.evidence_verification` is `"presence-and-consistency"`.

- **D-i. Overlapping rules.** Unchanged: rules that appear in both §3 and §6 are reported in the §6 phase.

- **D-j. Unsupported platform.** Unchanged: it is the only diagnostic, reported before the file is read.

- **D-k. Root pointer.** The root pointer is rendered `/`.
  - In `message`, control characters in pointer segments are escaped as `\uXXXX`: U+0000–U+001F, U+007F, U+2028 and U+2029 (F-18).
  - The `pointer` field keeps the raw RFC 6901 form, with credential-shaped segments replaced by `<redacted>`.

- **D-l. Project file location (F-7).** The file is always `<repositoryRoot>/kordrun.config.json`. There is no override option.
  - The file must be a regular file, not a link, and at most 1 MiB.

- **D-m. Credential-shaped project strings.** They produce warnings, not errors. This is unchanged; the echo policy is narrowed in §5.3.

- **D-n. Branch refusal (F-8, narrowed).**
  - Case-insensitive comparison applies only to `HEAD` (contract), `main`, `master`, `repository.default_branch` and the remote HEAD default. The last four follow start-task.mjs:85.
  - These compare exactly: the `refs/` prefix, the `<remote>/` prefix and `protected_branches` entries (contract:45, :141).

- **D-o. `extra_verification` source.** Unchanged: either source is allowed.

- **D-p. Later entries.** Unchanged: a later entry wins only if it is still a valid narrowing; superseded entries are kept in `superseded_overrides`.

- **D-q. Windows argument rules (F-14, C-14).**
  - A `platforms.windows` variant is always checked against the Windows rules, whatever platform is being loaded: the quote rule, the trailing-backslash rule and the batch metacharacter rule.
  - A base form is checked against the Windows rules only when `platform` is `windows`.
  - `platforms.linux` variants and base forms resolved for Linux are never checked against the Windows rules.

- **D-r. `max_turns` cap (F-15).** A task `max_turns` is capped only by the resolved lower-layer value. There is no shared limit.

- **D-s. Output objects (F-13).** Every output is a plain `Object.prototype` object or array: `config`, `resolution`, diagnostics, warnings and `resolveCommandArgv` results. Results are deep-frozen on success.
  - The parser's null-prototype objects never leave the module.

- **D-t. Prototype-named keys (F-5).**
  - In closed objects, `__proto__`, `constructor` and similar keys are ordinary unknown keys.
  - In the open `commands` map, `constructor` is a valid command ID. `__proto__` fails the ID pattern? No: it fails because of its leading underscores, so it is `schema.property-name`.
  - All lookups use own properties only (`Object.hasOwn`).

- **D-u. Schema annotations (Q1 answer).** The docs updater changes exactly two string values in place: the root `title` and the root `$comment`.
  - Each stays on its existing single line; no other byte changes.
  - The two examples stay byte-identical.
  - `provenance/dayflow-extraction.json` is not edited.

## 4. Settled interface (full; the test writer may rely only on this)

### 4.1 `tools/workflow/config-loader.mjs`
```js
export const PROJECT_CONFIG_FILE = 'kordrun.config.json';
export const SUPPORTED_SCHEMA_VERSIONS;  // frozen [1]
export const SUPPORTED_PLATFORMS;        // frozen ['windows','linux']
export function platformFromNode(nodePlatform);              // 'win32'->'windows', 'linux'->'linux', else input
export function defaultMachineLocal({ platform, env, home }); // all required; returns { '/machine/audit_data_dir': string }
export function sourceHash(bytesOrText);   // sha256-utf8-lf-v1 hex (fatal UTF-8, BOM kept, CRLF->LF); throws on invalid UTF-8
export function formatDiagnostic(diagnostic); // '<source>:<rendered pointer>: <problem>; expected <expected>; fix <fix>'
export function createGitAdapter({ env });    // real allowlisted adapter
export function loadConfig(options);          // synchronous
export function resolveCommandArgv(config, commandId, extraArgs = []);
```
`loadConfig` options:
```js
{
  repositoryRoot,              // required absolute path
  platform,                    // required string
  machineLocal: {              // optional; every member optional
    flags:    { '--data-dir'?: string, '--install-dir'?: string },
    env:      { [name: string]: string | undefined },   // only DAYFLOW_AUDIT_HOME, DAYFLOW_COLLECTOR_HOME read; '' = unset
    file:     { entries: [{ pointer: string, value: string }] } | null,
    defaults: { '/machine/audit_data_dir'?: string, '/machine/collector_install_dir'?: string, '/machine/claude_executable'?: string },
  },
  task: {                      // optional
    path: string,              // '<tasks.root>/<YYYY-MM-DD-slug>'
    overrides: [{ pointer, value, source, evidence }],   // chronological; may be []
  },
  git,                         // optional (args: string[], { cwd }) => { status: number, stdout: string, stderr: string }
}
```
Result:
```js
{ ok: true,  config, resolution, diagnostics: [], warnings }
{ ok: false, config: null, resolution: null, diagnostics, warnings }
```

**`config` members:**
- `platform`
- `schema_version`
- `project`
- `repository`, with `remote` and `protected_branches` defaulted
- `tasks`, with `branch_prefixes` and `new_task.base` defaulted
- `commands`
- `resolved_commands`: `{ <id>: { argv, cwd, exclusive_group: string | null, extra_args, description: string | null } }` for `platform`. `cwd` is repository-relative.
- `verification: { rules }`
- `ci: { required_checks } | null`
- `manual_acceptance`
- `docs`
- `agents: { profiles }`: the effective profiles for all seven roles
- `profiles: { configured, effective }`
- `concurrency`
- `task: { workflow, branch, base, branch_mode, delivery_mode, extra_verification }`
- `machine: { audit_data_dir, collector_install_dir, claude_executable }`: each value in clear text, or null

**`resolution` members:**
- `schema_version`
- `project_id`
- `repository_slug`
- `platform`
- `task_id`, or null
- `shared_defaults: { version: 1, label: 'shared:<package.json version>', algorithm: 'sha256-utf8-lf-v1', sha256 }`
- `sources: [{ layer, label, algorithm, sha256 | null }]`, in this order:
  1. shared
  2. project
  3. machine-local tiers used, with `sha256: null`, including `default`
  4. `task.json`, then each distinct evidence file, hashed
- `effective`: like `config`, but `machine.*` values and credential-shaped strings are `'<redacted>'`
- `configured_profiles`
- `applied_overrides: [{ layer, pointer, value | '<redacted>', source, evidence }]`, holding task entries plus flag, env and file machine entries
- `superseded_overrides`: same shape
- `evidence_verification`
- `remote_head_default`: string or null

`resolution` contains no absolute path, no `requested_*` and no `observed_*`.

### 4.2 `resolveCommandArgv(config, commandId, extraArgs)`
- **TypeError cases:** `config` was not produced by a successful `loadConfig`; `commandId` is not an own key of `config.resolved_commands`; `extraArgs` is not an array of strings.
- **Result:** `{ ok: true, argv, cwd }` or `{ ok: false, diagnostics }`. `argv` is a new plain array: the resolved argv followed by `extraArgs`. `cwd` is repository-relative. Nothing is rendered or executed.
- **Refusal.** A non-empty `extraArgs` when `extra_args` is false gives `arg.extra-not-allowed`, with source `kordrun.config.json` and pointer `/commands/<id>/extra_args`.
- **Element errors.** Each bad appended element is reported with source `extra-args` and pointer `/<index>`. The codes are `arg.empty`, `arg.control-character`, and, for `config.platform === 'windows'`, `arg.windows-quote`, `arg.windows-trailing-backslash` and `arg.batch-metachar`.
- `extra-args` is a selection-time label. It is not a configuration layer.

### 4.3 Thrown errors (API misuse or environment, never configuration content)
Each is an `Error` or `TypeError` with a `.code` property:

| Code | Error type | Condition |
|---|---|---|
| `ERR_KORDRUN_ARGUMENT` | TypeError | Bad option shapes, unknown flag name, bad `defaults` key, missing `platform` |
| `ERR_KORDRUN_ROOT_NOT_ABSOLUTE` | TypeError | `repositoryRoot` is not absolute |
| `ERR_KORDRUN_GIT_UNAVAILABLE` | Error | Spawn gives `ENOENT` |
| `ERR_KORDRUN_GIT_UNSAFE_REPOSITORY` | Error | Status 128 and stderr contains `safe.directory` |
| `ERR_KORDRUN_NOT_REPOSITORY` | Error | Status 128 from rev-parse otherwise |
| `ERR_KORDRUN_ROOT_NOT_TOPLEVEL` | Error | Real-path mismatch |
| `ERR_KORDRUN_GIT_FORBIDDEN` | Error | A non-allowlisted git call was attempted (internal guard) |
| `ERR_KORDRUN_DEFAULTS_INVALID` | Error | The shipped defaults or schema file is invalid |

During checks, `check-ignore` or `check-ref-format` exiting with a status other than 0 or 1 gives the diagnostic `git.unverifiable`.

### 4.4 Diagnostic object
```js
{ severity: 'error'|'warning', code, detail: string|null, layer: 'project'|'machine-local'|'task'|'shared'|'selection',
  source, pointer, problem, expected, fix, related: [{ layer, source, pointer }], message }
```
**Codes.** The D001 list still applies, with these changes:
- Removed: `file.not-regular` and `file.too-large`, merged into `file.invalid` with `detail` set to `not-regular` or `too-large`.
- Added: `task.record`, `machine.duplicate`, `machine.malformed`, `arg.empty`, `arg.control-character`.

**`detail` values:**
- Path defects: `absolute`, `drive-letter`, `backslash`, `dot-segment`, `empty`, `empty-segment`, `trailing-slash`, `control-character`, `colon`, `trailing-dot-or-space`, `reserved-name`.
- Branch refusal: `main`, `master`, `head`, `default-branch`, `protected-branch`, `remote-head-default`, `remote-prefix`, `refs-prefix`.
- Otherwise null.

### 4.5 `tools/workflow/config-json.mjs` — unchanged from D001
`decodeUtf8`, `parseJson`, `escapePointerSegment` and `joinPointer`. `parseJson` returns null-prototype values internally, and the test writer may only deep-compare after `structuredClone`. **Correction:** the test writer should compare with `JSON.parse(JSON.stringify(value))` instead, or test through `loadConfig`.

### 4.6 `tools/workflow/config-schema.mjs`
`SUPPORTED_SCHEMA_KEYWORDS` and `SCHEMA_CONTAINER_KEYWORDS` (`['$defs']`).

## 5. Diagnostic model (replaces the D001 §5 redaction part; ordering and short-circuits unchanged)

**5.1 Labels.** As in D001, plus three additions:
- `task:<task.path>/task.json` for recorded task values (D-h).
- `extra-args` for selection-time diagnostics.
- A cross-field diagnostic's `source` is the label of the operand with higher precedence; the other operand goes in `related`.

**5.2 Path-defect classifier.** It is applied to every `relativePath` failure, and to `cwd` values that fail both `anyOf` branches. All path problems use `expected a repository-relative POSIX path`.

| detail | problem | fix |
|---|---|---|
| absolute / drive-letter | `path is absolute or has a drive letter` | `use a repository-relative path` |
| backslash | `path contains a backslash` | `use / as the separator` |
| dot-segment | `path contains '..'` or `path contains '.'` | `remove '..' segments` / `remove '.' segments` |
| empty | `path is empty` | `set a non-empty path` |
| empty-segment | `path has an empty segment` | `remove the empty segment` |
| trailing-slash | `path has a trailing slash` | `remove the trailing /` |
| control-character | `path contains a control character (U+0000-U+001F or U+007F)` | `remove the control character` |
| colon / trailing-dot-or-space / reserved-name (code `path.rule`) | `path contains ':'` / `path segment ends in '.' or a space` / `path segment is a Windows reserved device name` | `rename the path so it is valid on Windows and Linux` |

Classifier precedence follows the table order. The first defect found is the only one reported for that value.

**5.3 Echo and redaction (narrowed per F-3).** Diagnostics may echo the following, but only if not credential-shaped:
- integers
- booleans
- enum values
- schema-valid identifiers (`project.id`, command, rule, manual and group IDs)
- branch names and prefixes
- unknown key names, with control characters escaped
- schema-valid repository-relative paths, needed for S-11

These are never echoed:
- machine-local values
- credential-shaped strings, and pointer segments that look like credentials (rendered `<redacted>`)
- free text: argv elements, `description`, `applies_when`, `requirement`, `$comment`, check names, `when`
- schema-invalid strings, which are described by the classifier instead

## 6. Merge, overrides and cross-field (changed parts only)
- **Defaults.** As in D-c.
- **Machine-local.** As in D-g.
- **Task.** As in D-h, D-p and D-r. The pointer and source table is unchanged, except that fixed-field misuse now uses the L-01 text.
- **Arguments.** As in D-q.
- **Branch refusal.** As in D-n.
- **Cross-field labels.** As in §5.1.
- Everything else unchanged.

## 7. Ownership (replaces D001 §7; still disjoint)

| Owner | Files |
|---|---|
| Implementer | `tools/workflow/config-json.mjs`, `config-schema.mjs`, `config-loader.mjs`, `config-defaults.v1.json` (all new). `package.json`: add `tools/workflow/config-defaults.v1.json` to `files`, and append `tests/config-json.test.mjs tests/config-loader.test.mjs tests/config-contract.test.mjs` to `test`. Nothing else. |
| Test writer | `tests/config-json.test.mjs`, `tests/config-loader.test.mjs`, `tests/config-contract.test.mjs` (new: the Q1 pins, H-04, the drift oracles, static checks), `tests/config-fixtures.mjs` (helpers: temporary directories, fake git, isolated real-git adapter, cleanup guard), and `tests/package.test.mjs` (existing assertions preserved; additions only) |
| Docs updater | As in D001, plus exactly the two schema string values (D-u), plus the CONFIG_LOADER.md known-limitations section (F-19) |
| Coordinator | `docs/tasks/2026-12-05-config-loader/**` |
| Off-limits | Unchanged (`plugin/**`, `templates/**`, `provenance/**`, `docs/workflow-config/examples/**`, `scripts/**`, `.github/workflows/**`, existing `tools/workflow/*.mjs`) |

Ordering note: the docs updater's schema edit must land before the final `npm run check`, because AC-20 asserts the substitution.

## 8. Acceptance criteria (replaces D001 §8)

- **AC-1 API boundary.**
  - The section 4 interface is implemented exactly.
  - The section 4.3 errors are thrown with distinct codes. Each is tested with a fake git that simulates `ENOENT`, `safe.directory` stderr, status 128 and a mismatched toplevel.
  - Outputs are plain objects (D-s), deep-frozen on success.
  - Static scan of the three config modules:
    - `process.env` appears only inside the default-adapter construction.
    - There is no `process.platform`, `process.cwd` or `homedir`.
    - `child_process` is imported only by `config-loader.mjs` and used only in `createGitAdapter`.
    - There are no imports of audit-store, agent-audit, collector, start-task or plugin-runtime.

- **AC-2 Decoding and parsing.** As in D001, with two changes:
  - There is no `projectFile` case.
  - Prototype-named keys are unknown only in closed objects (D-t). Tests:
    - `commands.constructor` loads as a valid command.
    - `verification.rules[0].commands: ["constructor"]` without that command gives `cross.unknown-command`.
    - `/task/extra_verification: ["constructor"]` without it gives `cross.unknown-command`.
    - `agents.profiles.constructor` gives `schema.unknown-key`.
    - `__proto__` as a command key gives `schema.property-name`.

- **AC-3 Version.** Unchanged.

- **AC-4 Schema.** As in D001.
  - The keyword check accepts `$defs` as a container. The committed schema passes it.
  - An unknown keyword injected into a copy throws `ERR_KORDRUN_DEFAULTS_INVALID`.
  - O-04 `null` is covered in the project layer here; see AC-9 and AC-10 for the other layers.

- **AC-5 Project semantics.** As in D001, with two refinements:
  - P-10 uses `path.outside-repository` for symlink and junction escapes.
  - Case-only mismatches use `path.case-mismatch`, detected by directory listing so the behaviour is the same on case-sensitive and case-insensitive filesystems.

- **AC-6 Platform and command forms.** Unchanged.

- **AC-7 Arguments.** As in D001, plus:
  - D-q: a `platforms.windows` variant containing `"` fails when loaded with `platform: 'linux'`. A Linux variant containing `"` loaded for windows passes. A base form containing `"` fails for windows and passes for linux.
  - `resolveCommandArgv` results follow §4.2: unknown ID gives a TypeError; C-11 refusal, one separate element, and the same rules apply to appended elements on windows.
  - C-07 and C-07b, load part: the elements `app.dayflow.task.* extra`, `$HOME`, `$(x)`, `` `x` ``, `$env:X`, `;`, `&&` (non-batch target), a leading `-`, and `x'; echo hi; '` all load with no error and no warning.

- **AC-8 Shared defaults.**
  - Profiles equal the plugin/agents frontmatter (the only oracle).
  - Limits equal the schema maxima.
  - Every schema `default` equals the resolved value for V-03.
  - `defaultMachineLocal` equals `defaultDataDir` for windows and linux, with explicit `env` and `home`, including `LOCALAPPDATA` and `XDG_DATA_HOME` set, unset and relative.
  - V-11 and O-03 hold.
  - The shared label and hash appear in `resolution`.

- **AC-9 Machine-local.** As in D001, plus:
  - `null` and non-string values in each tier are errors.
  - Duplicate file pointers give `machine.duplicate`, never last-wins.
  - A malformed entry or pointer gives `machine.malformed`.
  - Unknown flags and bad `defaults` keys throw a TypeError.
  - `default`-tier values appear only in `sources`.

- **AC-10 Task layer.** As in D001, adapted to D-h:
  - Recorded `workflow` and `branch` drive X-02 and X-04 without override entries.
  - `config.task` is null-valued when no task is given, and the task cross-field rules are skipped (fake git sees no `symbolic-ref`).
  - Recorded-value diagnostics use the `task:<path>/task.json` label.
  - X-03 uses a synthetic task.json, owned by the test writer, with `branch_mode: 'existing-local'` and `base_ref: 'refs/heads/feat/existing'`, plus a `/task/base` launch-argument entry. It gives `cross.base-reuse` and no `task.evidence-mismatch`.
  - A user-instruction entry for a fixed field gives the L-01 text.
  - `null` override values are errors.
  - A task `max_turns` above the resolved value gives `task.cap-exceeded`. At or below it is accepted (D-r).

- **AC-11 Cross-field.** As in D001. D-n is tested both ways:
  - `HeAd`, `MAIN`, `Master`, a case variant of the default branch and a case variant of the remote HEAD default are refused.
  - `Release` with `protected_branches: ["release"]` is accepted. `Refs/x` and `Upstream/x` with remote `upstream` are accepted.

- **AC-12 Diagnostics.** Standard format, codes and details as in §4.4, and ordering as in D001 §5.
  - Pointer control characters are escaped in `message`. Test: the key `"x\nkordrun.config.json:/a: fake"` produces a single-line message.
  - Echo and redaction follow §5.3.
  - Repeated runs give identical output.
  - Each row in the must-contain table below is asserted.
  - Golden strings, compared exactly (the shared label is taken from package.json at test time):
    - **D-01 golden fixture.** Project: `/repository/hostt` unknown, and `docs[0].path` `"docs/../README.md"`. Machine: `DAYFLOW_AUDIT_HOME` relative. Task (`prompts/001.md`): `/verification/rules` forbidden. Cross-field: project `max_active_agents: 1` with no `max_implementers`. Expected five messages in this order:
      1. `kordrun.config.json:/repository/hostt: unknown key 'hostt'; expected one of $comment, host, slug, default_branch, remote, protected_branches; fix remove or rename the key`
      2. `kordrun.config.json:/docs/0/path: path contains '..'; expected a repository-relative POSIX path; fix remove '..' segments`
      3. `env:DAYFLOW_AUDIT_HOME:/machine/audit_data_dir: value is not an absolute native path; expected an absolute native path for linux (~ and environment variables are not expanded); fix set an absolute path` (fixture uses `platform: 'linux'`)
      4. `task:docs/tasks/<id>/prompts/001.md:/verification/rules: the task layer cannot set this field; expected no task value; fix use /task/extra_verification to add checks, or change the project file through review`
      5. `kordrun.config.json:/concurrency/max_active_agents: max_implementers 2 at shared:<v>:/concurrency/max_implementers (shared) exceeds max_active_agents 1 at kordrun.config.json:/concurrency/max_active_agents (project); expected max_implementers ≤ max_active_agents; fix set both`
    - **X-07 golden fixture.** `/repository/hostt` unknown; a task entry `/concurrency/max_active_agents` 5 with project unset; a task entry `/verification/rules`. Expected messages: message 1 above, then `task:docs/tasks/<id>/prompts/001.md:/concurrency/max_active_agents: 5 exceeds the resolved value 3 (shared cap 3); expected ≤ 3; fix lower the request, or change the shared defaults through review`, then message 4 above.

- **AC-13 Credentials.** Unchanged.

- **AC-14 Resolution.** As in D001, plus:
  - `JSON.stringify(resolution)` contains neither form of the temporary root (native `\` or `/` separators).
  - It contains no machine canary.
  - Default-tier values are absent from `applied_overrides`.

- **AC-15 Isolation and examples.** As in D001, plus:
  - Real-git integration tests use the isolated adapter (D-f).
  - Mutation snapshots are taken with `GIT_OPTIONAL_LOCKS=0`. The test's own `git status` runs with that variable set, before and after.
  - C-13, load part: both examples load from a temporary root whose name contains a space, `'`, `[`, `]`, `$` and a non-ASCII character.

- **AC-16 Package.** Unchanged.

- **AC-17 Bootstrap preserved.** Existing assertions are preserved; additions only. Otherwise unchanged.

- **AC-18 CI.** As in D001. Table-driven cases use fake git, so the Windows job stays within its 15-minute timeout (F-21).

- **AC-19 Documentation.** As in D001, plus the F-19 known-limitations section in docs/CONFIG_LOADER.md.

- **AC-20 Q1 pins (test writer, `tests/config-contract.test.mjs`).**
  - **(a) Schema.** Read `docs/workflow-config/project-config.v1.schema.json` as text and normalise CRLF to LF. Locate the first line matching `^  "title": "(?:[^"\\]|\\.)*",$` and the first line matching `^  "\$comment": "(?:[^"\\]|\\.)*",$`. Replace their string literals with pinned constants holding the original values (copied by the test writer from base `9fb106b`). The sha256 of the result must equal `extracted_sha256` for the schema entry in `provenance/dayflow-extraction.json`, read at test time (`be90dbae…`).
    - This proves that only those two values changed.
    - Separately, assert that the current root `title` and `$comment` no longer contain "not implemented".
  - **(b) Examples.** For both examples, the LF-normalised sha256 equals provenance `extracted_sha256` (`b8296cc2…`, `0192e6e4…`). The coordinator verified that these equal the LF bytes.

- **AC-21 H-04 field-set guard (test writer, `tests/config-contract.test.mjs`).**
  - Walk the schema to get its field paths in contract notation: `commands.<id>`, `agents.profiles.<role>`, `verification.rules[]`, `manual_acceptance[]`, `docs[]`, platform variants as `.windows` / `.linux`.
  - Extract the first-column code spans of the contract §3 table, between the `## 3.` and `## 4.` headings, expanding `a` / `.b` shorthand rows.
  - Assert both sets match, ignoring `$schema`, `$comment` and nested `$comment`.
  - The expected mapping lives in the test, and its notation rules are documented in the test file.

### Must-contain table (assert the code plus these substrings; `detail` where given)

| Row | Code (detail) | Must contain |
|---|---|---|
| S-01 | `schema.required` / `schema.any-of-required` | `required` / `at least one of` and the alternatives |
| S-02 | `schema.type` | `expected <type>`; for null: `null is invalid` |
| S-03 | `schema.unknown-key` | `unknown key '<key>'`; for `/delivery` the fix contains `task-only user instruction (/task/delivery_mode)` |
| S-04 | `schema.enum` | the allowed values listed (`github`; `low, medium, high, xhigh, max`) |
| S-05 | `schema.minimum` / `maximum` / `min-items` / `min-length` / `unique-items` | the bound (`at least 1`, `at most 3`), `non-empty`, `unique` |
| S-06, S-09 | `schema.pattern` / `schema.property-name` / `schema.unique-items` | `expected` naming the pattern kind (ID, branch name, prefix ending in '/', owner/name, model name) |
| S-07 | `id.duplicate` | both pointers |
| S-08 | `scratch.not-ignored` | fix `add it to .gitignore or use an ignored directory` |
| S-10 | `ref.format` | `git check-ref-format` |
| S-11 | `path.missing` / `path.not-file` | the pointer and the path value |
| R-01 | `version.missing` | pointer `/schema_version`; fix `add "schema_version": 1` |
| R-02 | `version.type` | `expected integer`; `no coercion` |
| R-03 | `version.unsupported` | `unsupported`; `supported: 1`; `no migration`; fix `use a workflow package that supports it` |
| P-01 | `schema.pattern` (absolute / drive-letter) | `absolute or has a drive letter`; fix `repository-relative path` |
| P-02 | (backslash) | `backslash`; fix `use /` |
| P-03 | (dot-segment) | `path contains '..'` or `'.'` |
| P-04 | (empty / empty-segment) | `empty` |
| P-05 | (trailing-slash) | `trailing slash` |
| P-06 | (control-character) | `control character` |
| P-08 | `path.rule` (colon / trailing-dot-or-space / reserved-name) | the matching §5.2 problem |
| P-10 | `path.outside-repository` / `path.case-mismatch` | `resolves outside the repository` / `differs only by case` |
| P-11 | `machine.not-absolute` | `not an absolute native path`; `not expanded`; no value |
| C-01a, C-02 | `command.no-argv` | command ID, OS, `resolved form has no argv` |
| C-03 | `platform.unsupported` | the OS name; `windows or linux` |
| C-08 | `schema.pattern` (empty) | element index; `Windows PowerShell 5.1 drops empty arguments` |
| C-09 | `schema.pattern` (control-character) | element index; `control character` |
| C-10 | `arg.batch-metachar` | `cmd.exe re-parses it`; fix `remove it or use a non-batch target` |
| C-14 | `arg.windows-quote` / `arg.windows-trailing-backslash` | `PowerShell 5.1 passes embedded quotes unescaped` / `trailing backslash can escape the closing quote` |
| C-11 | `arg.extra-not-allowed` | `extra arguments are not allowed for this command` |
| C-17 | `path.missing` / `path.not-directory` | command ID, OS, `resolved cwd is not an existing directory` |
| O-01 | `machine.layer-forbidden` | golden example (d) text; no value |
| O-04 | `schema.type` / `machine.malformed` / `task.value` | `null is invalid` |
| T-03 | `task.cap-exceeded` | golden example (c) text |
| T-04 | `task.cap-exceeded` | `<task label>:/concurrency/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value` |
| T-06 | `task.forbidden-field` | `the task layer cannot set this field`; for rules, `use /task/extra_verification` |
| T-07 | `task.source` | `needs an explicit user instruction` |
| T-08 | `task.source` / `task.value` | `only local-commit, only from a user instruction`; for merge, `there is no merge option` |
| T-09 | `cross.unknown-command` / `schema.pattern` | element index; for `!x`, `tasks cannot remove checks` |
| T-10 | `task.unknown-field` / `task.cap-exceeded` | `cannot raise a cap, remove a gate or enable merging`; fix `reviewed change to shared defaults` |
| T-11 | `task.evidence` | `evidence is always required` |
| X-01 | `cross.concurrency` | golden D-01 message 5 form; `set both` |
| X-02 | `cross.bug-prefix` | ``bug work requires a branch starting with the configured `tasks.branch_prefixes.bug` (`bug/`)``; both pointers and layers |
| X-03 | `cross.base-reuse` | `--base is only for a new branch`; both pointers |
| X-04 | `cross.branch-refused` (detail = rule) | `branch is refused` and the rule name |
| X-05 | `cross.unknown-command` | pointer `/verification/rules/<n>/commands/<m>`; `known ids: <sorted list>` |
| X-06 | `cross.scratch-in-root` | both pointers |
| L-01 | `task.fixed-field` | `branch/base/workflow are fixed for this task; start a new task` (full message adds `; expected the value recorded at launch; fix start a new task`) |
| L-04 | `task.outside-root` | `record is outside tasks.root; changing tasks.root with existing records is unsupported in v1` |
| K-01 | `credential.suspected` | `looks like a credential`; fix `use the environment or a credential store`; element index; no value |
| D-02 | `parse.syntax` / `parse.root-type` | `line <n>, column <m>`; for comments, fix `use $comment`; root at `/` |
| D-04 | `parse.duplicate-key` | the key and its pointer |
| D-05 | `file.missing` | `kordrun.config.json`; fix `create kordrun.config.json at the repository root` |
| D-06 | any | `~0` / `~1` escaping; zero-based index |

## 9. Mapping changes (other rows unchanged)

| Group | Revision 3 |
|---|---|
| C-07, C-07b | load part → AC-7; real-shell part → **shell** |
| C-13 | load part (root path characters) → AC-15; shell part → **shell** |
| C-14 | AC-7 per D-q |
| O-04 | AC-4, AC-9, AC-10 |
| M-01 | AC-9: `default` tier only in `sources` |
| T-01 | AC-10: `applied_overrides: []` even when machine defaults resolve |
| X-02, X-03, X-04 | AC-10 and AC-11, driven by task.json (D-h) |
| H-04 | AC-21 |
| E-01–E-10 | **Dayflow-migration deferral** (needs the Dayflow repository) |
| Q1 promise | AC-20 |
| D-05 | AC-2 with the fix text above (see A-2) |

## 10. Verification — unchanged, except for D-f and F-21 (fake git for table cases, isolated real git for integration) and the AC-20 ordering note in §7.
## 11. Documentation — unchanged, plus D-u (two schema strings) and F-19 (known limitations).

---

## A. Points where the dispositions or oracle need coordinator attention (with evidence)

- **A-1. Example (i) contradicts §8 (new finding).**
  - Contract example (i) renders `task:<prompt path>:/concurrency/max_active_agents = 3 exceeds …` (WORKFLOW_CONFIG_CONTRACT.md:215).
  - That breaks the mandatory `<source>:<json-pointer>: <problem>` form (contract:168), and example (c) at line 209 follows that form.
  - The plan normalises the message to `…/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); …` (T-04 row).
  - The docs updater should record this under the contract's "Implementation decisions". I see no need for a user question, since the §8 format is normative and the example is illustrative.

- **A-2. D-05 fix text.**
  - The oracle's D-05 fix is "create it or set its name" (VALIDATION_CASES.md:231). F-7 removed the name override, so "set its name" cannot be offered.
  - The plan uses `create kordrun.config.json at the repository root`. This is a deliberate deviation, to be listed in the VALIDATION_CASES coverage section.

- **A-3. P-10 wording.**
  - P-10 gives one must-contain, "resolves outside the repository", for both symlink escapes and paths that differ only by case (VALIDATION_CASES.md:85).
  - A case-only mismatch does not resolve outside the repository, so that wording would be misleading. The plan uses `path.case-mismatch` with `differs only by case`, which is still an error.
  - If the coordinator wants the literal oracle wording for both cases, add it to the case-mismatch problem text. This is an implementer-only change.

- **A-4. F-4 pin mechanism.**
  - The disposition says to pin the stripped structure "via provenance hash of the extracted bytes". The provenance hash covers the full original bytes, including the old `title` and `$comment`, so it cannot verify a stripped structure directly.
  - AC-20(a) instead substitutes the pinned original strings back into the current text and compares the result with provenance `extracted_sha256`. This is byte-exact.
  - It requires the docs updater to edit the two values in place (D-u).
  - I consider this consistent with the disposition's intent. It is not a deviation in substance.

No other disposition seems wrong to me.
