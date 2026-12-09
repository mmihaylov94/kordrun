# Configuration loader

Status: **loader API implemented; consumed by plugin task startup and resume, verification, delivery context, CI readiness, dispatch profiles, task overrides, the legacy start-task CLI and the validator profiles.** `tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` according to the [contract](WORKFLOW_CONFIG_CONTRACT.md) (schema version 1). The runtime caller is `tools/workflow/project-context.mjs`; `start-task.mjs` and `validate.mjs` reach it for a configured repository. The loader, `config-json.mjs`, `config-schema.mjs`, the defaults, the schema and a generated `package.json` are in the installed plugin artifact. This repository has no active `kordrun.config.json`.

Files, all in `tools/workflow/`: `config-loader.mjs` (API), `config-json.mjs` (strict JSON parser), `config-schema.mjs` (schema subset validator and path rules) and `config-defaults.v1.json` (shared defaults). The schema is `docs/workflow-config/project-config.v1.schema.json`. Supported schema versions are 1 and 2: `docs/workflow-config/project-config.v2.schema.json` is read only for a document that declares version 2, and a loader copy that has only the v1 schema still loads v1 files. Version 2 fields and rules: [contract section 16](WORKFLOW_CONFIG_CONTRACT.md#16-schema-version-2-verification-routes-device-acceptance-and-progress) and [section 17](WORKFLOW_CONFIG_CONTRACT.md#17-schema-version-2-project-specialist-agents) (specialist agents). The package has no dependencies.

The loader never executes a configured command and never derives the project location, platform or machine-local values from the host. Its only subprocess is `git`, through four read-only, allowlisted subcommands (below).

## API

```js
import { loadConfig, resolveCommandArgv } from './tools/workflow/config-loader.mjs';
const result = loadConfig({ repositoryRoot, platform: 'linux' });
```

Exports: `PROJECT_CONFIG_FILE`, `SUPPORTED_SCHEMA_VERSIONS`, `SUPPORTED_PLATFORMS`, `platformFromNode`, `defaultMachineLocal`, `sourceHash`, `formatDiagnostic`, `createGitAdapter`, `loadConfig` (synchronous) and `resolveCommandArgv`. `config-json.mjs` and `config-schema.mjs` export internal helpers and are not a public API.

### Inputs (`loadConfig(options)`)

| Option | Meaning |
| --- | --- |
| `repositoryRoot` | Required absolute path. On Windows hosts it must start with a drive letter or UNC prefix. Its real path must equal the git top-level directory. The file read is always `<repositoryRoot>/kordrun.config.json`; there is no name override. |
| `platform` | Required string: `windows` or `linux`. `platformFromNode('win32')` helps callers map. Any other value gives the diagnostic `platform.unsupported`; there is no fallback to the base form. |
| `machineLocal` | Optional `{ flags, env, file, defaults }`; see below. |
| `task` | Optional `{ path, overrides }`. `path` is `<tasks.root>/<YYYY-MM-DD-slug>`; the record is read from `<path>/task.json`. `overrides` are chronological `{ pointer, value, source, evidence }` entries. |
| `git` | Optional adapter `(args, { cwd }) => { status, stdout, stderr }`. Default: `createGitAdapter({ env: process.env })`, the only place `process.env` is read. |

Unknown option or member names, wrong shapes and a non-absolute root throw (see Thrown errors). The project file must be a regular file (not a link or directory) of at most 1 MiB, read as UTF-8 (one leading BOM accepted). Duplicate keys are errors. Unknown keys are errors in every object. A project file that cannot be read (for example a permission error) throws the raw filesystem error: it is an environment problem, not configuration content. An unreadable `task.json` or evidence file is a diagnostic.

### Outputs

```js
{ ok: true,  config, resolution, diagnostics: [], warnings }
{ ok: false, config: null, resolution: null, diagnostics, warnings }
```

All returned objects are plain objects, and successful results are deep-frozen. Repeated calls with the same inputs return identical results. No partial configuration is ever returned.

- `config`: `platform`, `schema_version`, `project`, `repository` (defaults applied), `tasks`, `commands`, `resolved_commands` (per command for the loaded platform: `argv`, repository-relative `cwd`, `exclusive_group`, `extra_args`, `description`), `verification`, `ci`, `manual_acceptance`, `docs`, `agents.profiles` (effective; version 2 adds `agents.specialists` only when declared, contract section 17), `profiles.configured` and `profiles.effective`, `concurrency`, `task` (`workflow`, `branch`, `base`, `branch_mode`, `delivery_mode`, `extra_verification`), and `machine` (**clear-text** audit data directory, collector install directory and Claude executable, or null).
- `resolution`: safe metadata for audit use, with no absolute path and no machine-local value. It has `schema_version`, `project_id`, `repository_slug`, `platform`, `task_id`, `shared_defaults` (label `shared:<package version>`, algorithm `sha256-utf8-lf-v1`, hash), `sources` (shared, project, machine-local tiers used, then `task.json` and each distinct evidence file; each hashed except machine-local), `effective` (like `config` but machine values are `<redacted>`), `configured_profiles`, `applied_overrides`, `superseded_overrides`, `evidence_verification` and `remote_head_default`. Task-file `sources[].label` is the bare repository path. The whole `resolution` object is passed through credential redaction (see Redaction).
- `resolveCommandArgv(config, commandId, extraArgs = [])`: selection only; it renders and executes nothing. It accepts only a `config` from a successful `loadConfig` and an own command ID (otherwise a `TypeError`). It returns `{ ok: true, argv, cwd }` (the resolved argv followed by the extra arguments) or `{ ok: false, diagnostics }`. Extra arguments are refused unless the command has `extra_args: true`; each is checked for emptiness and control characters, and on Windows for quotes, a trailing backslash and batch metacharacters.
- `sourceHash(bytesOrText)`: `sha256-utf8-lf-v1` (fatal UTF-8 decode, BOM kept, CRLF to LF).

### Thrown errors (API misuse or environment, never configuration content)

Each has a `.code`.

| Code | Type | Condition |
| --- | --- | --- |
| `ERR_KORDRUN_ARGUMENT` | TypeError | Bad option shape, unknown option, flag or default name, missing `platform` |
| `ERR_KORDRUN_ROOT_NOT_ABSOLUTE` | TypeError | `repositoryRoot` is not absolute; on Windows hosts `\repo`, `/repo` and `C:relative` also throw (a drive letter or UNC prefix is required) |
| `ERR_KORDRUN_GIT_UNAVAILABLE` | Error | `git` not found (see Git for the Windows lookup) |
| `ERR_KORDRUN_GIT_UNSAFE_REPOSITORY` | Error | git refused the repository (`safe.directory`) |
| `ERR_KORDRUN_NOT_REPOSITORY` | Error | The root is missing, not a directory or not in a git work tree |
| `ERR_KORDRUN_ROOT_NOT_TOPLEVEL` | Error | The root is not the git top-level directory |
| `ERR_KORDRUN_GIT_FORBIDDEN` | Error | An internal guard refused a git call outside the allowlist |
| `ERR_KORDRUN_DEFAULTS_INVALID` | Error | The shipped defaults, schema or package version is invalid, or the schema uses an unsupported keyword |

### Git

The loader (including a caller-supplied adapter) may run only: `rev-parse --show-toplevel`; `check-ref-format refs/heads/<name>`; `check-ignore --quiet --no-index -- <dir>/kordrun-probe`; and `symbolic-ref --quiet refs/remotes/<remote>/HEAD`. The last runs only when a valid task record was read. The default adapter sets `GIT_OPTIONAL_LOCKS=0` and `GIT_TERMINAL_PROMPT=0` and removes, case-insensitively, inherited variables that could redirect git: `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`. On Windows hosts the default adapter resolves git only from absolute `PATH` entries (`.com` or `.exe`), never from the child's cwd or relative `PATH` entries; if none is found it throws `ERR_KORDRUN_GIT_UNAVAILABLE`. An exit status other than 0 or 1 from `check-ref-format` or `check-ignore` gives `git.unverifiable`.

## Diagnostics

Format: `<source>:<json-pointer>: <problem>; expected <x>; fix <y>` (`formatDiagnostic`). Each diagnostic object has `severity`, `code`, `detail`, `layer`, `source`, `pointer`, `problem`, `expected`, `fix`, `related` (other operands: `{ layer, source, pointer }`) and `message`. The root pointer is `/`. Control characters, U+2028 and U+2029 are escaped as `\uXXXX` in `message`.

Sources: `kordrun.config.json`; `shared:<version>`; `machine-local-file`, `env:<NAME>`, `flag:<flag>`, `default`; `task:launch-argument`, `task:<evidence path>`, `task:<task.json path>`; `extra-args` (selection time only).

### Order and short-circuits

1. API misuse and environment problems throw (above).
2. An unsupported platform is the only diagnostic.
3. Project file diagnostics that stop everything else: `file.missing`, `file.invalid` (detail `not-regular` or `too-large`), `parse.utf8`, `parse.syntax`, `parse.duplicate-key`, `parse.root-type`. Then `version.missing`, `version.type` or `version.unsupported` (a version outside 1 and 2; the message ends `(supported: 1, 2)`) is the only diagnostic.
4. Otherwise all errors are collected, in this order: project file (schema and semantic errors in document order), machine-local (file entries, `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME`, flags, defaults), the task record and override entries (chronological), then cross-field rules in contract section 6 order: concurrency, bug prefix, `--base` with a reused branch, branch refusal, command references, scratch inside root. A rule whose operand already failed is suppressed.

### Codes

- Parse and file: `parse.*`, `file.*`, `version.*`, `platform.unsupported`.
- Schema: `schema.type`, `enum`, `const`, `pattern`, `minimum`, `maximum`, `min-length`, `min-items`, `unique-items`, `required`, `any-of-required`, `unknown-key`, `property-name`. Path-defect `detail` values: `absolute`, `drive-letter`, `backslash`, `dot-segment`, `empty`, `empty-segment`, `trailing-slash`, `control-character`, and for `path.rule`: `colon`, `trailing-dot-or-space`, `reserved-name`. An unknown permission-like key under a command (for example `allowed_tools`) gets the fix "remove the key; configuration grants no permission". Two codes have a further `detail` value: `ancestor` for `path.not-directory` and `resolved` for `cross.scratch-in-root` (both described below).
- Project semantics: `id.duplicate`, `ref.format`, `path.rule`, `path.case-mismatch`, `path.outside-repository`, `path.missing`, `path.not-file`, `path.not-directory`, `scratch.not-ignored`, `command.no-argv`, `arg.windows-quote`, `arg.windows-trailing-backslash`, `arg.batch-metachar`, `git.unverifiable`.
  - A path that differs only by case from an existing entry is `path.case-mismatch`.
  - A link or junction leaving the repository, and any entry that cannot be resolved to a real path (dangling or looping link, unreadable directory), is `path.outside-repository`; the latter reads "cannot be resolved to a real path inside the repository (<errno code>)".
  - An existing `tasks.root` or `tasks.scratch_dir` must be a directory (`path.not-directory`); neither needs to exist. If an existing ancestor is not a directory (`file.txt/tasks`, `file.txt/a/b`), the code is also `path.not-directory`, with `detail: ancestor` and the problem naming the existing non-directory prefix. A link that leaves the repository, or that cannot be resolved, is still reported first as `path.outside-repository`. A docs, procedure or command `cwd` path below an existing file stays `path.missing`.
  - For the Windows batch-file rule, trailing dots and spaces are stripped from the basename of `argv[0]` before the extension test (`run.bat.` is treated as `run.bat`).
- Version 2 only: `covers.unknown-command`, `covers.self`, `covers.cycle`, `neutral.path-rule`, `device.path-rule`, `neutral.inside-tasks-root`, `neutral.never-neutral`, `progress.threshold-order`. The path rules are lexical; the path need not exist. The loader keeps its own cycle check and copy of the two default thresholds, and adds no export or import.
  - `agents.specialists` (contract section 17): `specialists.duplicate-agent`, `specialists.kordrun-prefix`, `specialists.independence` (writer and independent roles in one entry), `specialists.too-many-tags` (more than 8). These rules read the document only: no `.claude/agents` file is read and the git allowlist is unchanged; definitions are checked by the runtime. `effective.agents.specialists` (`{agent, roles, tags, description}`, no hash) is present only when declared. Fixture-tested only.
- Machine-local: `machine.malformed`, `not-absolute`, `duplicate`, `layer-forbidden`, `unknown-pointer`.
- Task: `task.record`, `outside-root`, `unknown-field`, `forbidden-field`, `source`, `fixed-field`, `evidence`, `value`, `evidence-mismatch`, `cap-exceeded`.
  - The recorded `base_ref` is checked with `git check-ref-format refs/heads/<name>`, the same form as `branch` and the project base, in every branch mode. A rejected name is `task.record` at `/base_ref`. An unexpected git status is `git.unverifiable` at `/base_ref`. `config.task.base` is unchanged: `base_ref` for `branch_mode: new`, otherwise null.
- Cross-field: `cross.concurrency`, `bug-prefix`, `base-reuse`, `branch-refused` (detail: `main`, `master`, `head`, `default-branch`, `protected-branch`, `remote-head-default`, `remote-prefix`, `refs-prefix`), `unknown-command`, `scratch-in-root`. `known ids` in `cross.unknown-command` lists only keys that match the ID pattern.
  - `scratch-in-root` applies the lexical rule first (`detail: null`). When `tasks.root` or `tasks.scratch_dir` crosses a link or junction, it also compares the resolved paths and reports `detail: resolved` if scratch resolves to a location equal to or inside root. A missing descendant is resolved through its deepest existing ancestor. Without a link the lexical rule alone decides. The message shows the configured values, never a host path. A path error on either field suppresses the rule, as before.
- Selection: `arg.extra-not-allowed`, `arg.empty`, `arg.control-character` (plus the Windows codes above).
- Warnings (never block): `credential.suspected`, `git.remote-head-unknown`.

### Redaction

Machine-local values never appear in a diagnostic, `resolution` or `applied_overrides` (shown as `<redacted>`). Every value a diagnostic echoes goes through a credential check and is replaced by `<redacted>` if credential-shaped; control characters are escaped. The whole `resolution` is redacted for credential-shaped strings, including `configured_profiles`, `repository_slug`, task labels and evidence paths. A credential-shaped evidence path is accepted and shown as `<redacted>`. Credential-shaped key names in pointers are rendered `<redacted>`. Free text (argv elements, descriptions, conditions, `$comment`) and schema-invalid strings are not echoed. A credential-shaped value inside a task override is redacted in `applied_overrides` but produces no warning (project-file strings do: `credential.suspected`). Detection is heuristic and is a documented limit (contract section 9).

## Evidence verification limits

`resolution.evidence_verification` is always `presence-and-consistency`. For a `launch-argument` entry the evidence must be the task's `task.json` and the value must equal the value recorded there (`branch`, `workflow`, and `base_ref` for a new branch). For a `user-instruction` entry the evidence must be an existing UTF-8 file in the task directory that is not `task.json`, `status.md`, `agents/execution.md` or under `records/`. The loader does **not** verify that the file text contains the instruction, that the launch arguments were really given (`task.json` records resolved values only), or who wrote the file.

## Machine-local input model

The loader reads no machine-local file and no environment variable on its own. The caller passes `machineLocal`; `tools/workflow/machine-local.mjs` builds it (`resolveMachineLocal(...).loaderInput`) and `project-context.mjs` passes it, so machine values reach every configured command. A resolver error stops the command with its own headline ("Machine-local configuration is invalid (<sources>); nothing was changed."); machine values are never printed.

- `flags`: `--data-dir`, `--install-dir`;
- `env`: `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME` and `KORDRUN_CLAUDE_EXECUTABLE` are read before `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME` and `DAYFLOW_CLAUDE_BIN` (empty means unset). A pair with equal values (compared lexically: normalized, case-insensitive on Windows, no real path) uses the Kordrun label (`env:KORDRUN_AUDIT_HOME`); different values are `machine.env-conflict`;
- `file`: `{ entries: [{ pointer, value }] }`, read from the machine-local file. Location and format are in [contract section 5](WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer): `KORDRUN_MACHINE_FILE`, else `%APPDATA%\Kordrun\machine.json` (Windows) or `$XDG_CONFIG_HOME/kordrun/machine.json` (Linux), strict JSON with `schema_version: 1`, kept outside repositories;
- `defaults`: caller values per `/machine/*` pointer. `defaultMachineLocal({ platform, env, home })` is still the legacy Dayflow default for the audit data directory; the runtime passes `machineDefaults(...)` instead, which applies the clarification C2 rule (the legacy location while it exists; both audit stores is `ERR_KORDRUN_STORE_CONFLICT`; otherwise the Kordrun location). When both collector install directories exist, runtime commands leave that default out and emit a labels-only warning, while the collector itself refuses. The Claude executable has no path default and no flag.

Precedence per value: flag, environment, file, default. Values must be absolute native paths for the loaded platform; `~` and variables are not expanded. `null`, non-strings, duplicate file pointers and malformed entries are errors. A file entry outside `/machine/` is `machine.layer-forbidden`; a project-config key in the machine file is also `machine.layer-forbidden`, and an unknown key is `machine.unknown-key`. Values from the default tier appear only in `resolution.sources`; `effective.machine` holds `<redacted>` values and the audit records labels with `evidence: null`. Under `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1` (either), defaults are ignored and the file counts only when `KORDRUN_MACHINE_FILE` names it.

## Consumed by the plugin runtime

The runtime passes the consuming repository's root (never the plugin directory) and `platformFromNode(process.platform)`. It also passes the machine-local input above, so `effective.machine` carries `<redacted>` values and `resolution.sources` the labels; the resolver's warnings (labels only) join the result's `warnings`. Those warnings are also stored in each recorded resolution's `warnings`, so the task audit can show label-level machine state (never a value); a change in them is not a source change and never makes `resume` append a resolution.

- `prepare`, `start`, `resume`, `bind`, `record`, `report` and `fingerprint` load the project file. An absent file means the bootstrap policy. An invalid file stops the command with the diagnostics and `warning:` lines, and there is no fallback. `prepare`, `start`, `resume` and `bind`, and `record` for a configured task, also require the file to be tracked and unmodified; the read-only `report` and `fingerprint` do not. `record` for a bootstrap task that has not adopted configuration does not load the file.
- `start` uses `repository.remote`, `default_branch`, `protected_branches`, `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` and `tasks.scratch_dir`. It validates the target base/branch configuration in a temporary detached worktree before switching. A hook or filter failure at that step refuses start with nothing checked out. Only while its path is still a real directory inside this run's temporary parent is the worktree removed, with `git worktree remove --force` (never through a link); on failure only this run's own directory and administrative entry are removed, after ownership is verified (no `git worktree prune`). If anything remains or cannot be checked, start fails before the switch with no task files or records, and the output shows the exact paths needed for recovery. A failure during the real switch prints the "stopped after switching" output.
- `start` is stricter than the loader alone. It refuses a target whose enforced settings (remote, default and protected branches, new-task base, prefixes, `tasks.root`, `scratch_dir`) or `project.id` differ from the checkout's, even if the target file is valid; the loader has no rule for a feature-prefix change. A target whose content differs only in unenforced settings is accepted, and the evidence hashes the target blob. In an unconfigured repository run `prepare` before `start`: it adds the `.kordrun/` exclude, so a prompt saved there earlier makes `start` report a dirty tree.
- Each configured task keeps `launch_arguments` and `configuration` in `task.json` and immutable `config-resolution` records (evidence: `resolution` plus `warnings`; `applied_overrides` holds launch-argument entries only). Details: [audit protocol](../plugin/docs/AUDIT.md).
- `resume` re-resolves on every call and appends only for a changed project file, a changed shared defaults hash or changed task overrides. The shared label (`shared:<package version>`) is informational: it records which package version resolved the configuration, and a label-only difference (a package version bump) is not a change. A historical task adopts configuration at its first resume in a configured repository.
- `start` and `resume` print a summary of enforced settings, guidance, the per-role profile evaluation with blocked roles, and the unmigrated list ([protocol](../plugin/docs/WORKFLOW.md)).
- `dispatch-profile <task-dir> --role <role> --worker <id>` evaluates `agents.profiles` of the latest verified `config-resolution` record against the installed agent definitions before each `kordrun:` dispatch. It prints the decision (`dispatch`, `resume`, `replacement-required` or `blocked`), the Agent parameters to send and the `profile_evidence` to record. Exit 1 means blocked, 2 invalid input, 3 a precondition. The evaluator `tools/workflow/dispatch-profile.mjs` imports no local module. Rules: [contract section 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions).
- `verify context|select|check`, `delivery-context` and `ci-readiness` load the configuration for a configured task; a bootstrap task uses the bootstrap policy (`verify context` reports `configured: false`). An invalid, uncommitted or changed-unresolved file, a wrong branch (`delivery-context` reports it as a problem instead) or a task that has not adopted configuration is a precondition: exit 3 with `kordrun-precondition` JSON, never a bootstrap fallback. `verify select` renders each selected command (resolved argv, absolute native cwd, `powershell` or `posix`) for the agent's own shell tool and does not execute it. `verify run` (version 2 configurations only) executes the same selected `run` commands from the committed, unmodified file in one call, sequentially through the declared shell; every other command only renders them (fixture-tested only). Details: [contract sections 7 and 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions), [workflow guide](../plugin/docs/WORKFLOW.md).
- For a version 2 configuration the effective resolution adds `schema_version: 2`, per command `covers`, `expected_minutes` and `reads_neutral_paths`, `verification.neutral_paths`, `device_acceptance` and `progress.thresholds` (only declared keys); the resolution record itself keeps `schema_version: 1`, and version 1 files resolve byte-identically. `verify select` takes `--prior` and `--context` only with version 2 (`usage.v2-only` otherwise), and `progress` reads thresholds and `expected_minutes` from the latest recorded resolution. Defaults live in the consumer modules, not in `config-defaults.v1.json`. Fixture-tested only. See [USER_WORKFLOWS.md](USER_WORKFLOWS.md#diagnostics-and-recovery).
- `routing <task-dir> [--role <role>] [--tags <t1,t2>]` reads `effective.agents.specialists` from the latest verified `config-resolution` record (unconfigured tasks and resolutions without specialists fall back to the built-in agents) and checks each definition and root project skill live (tracked in HEAD, unmodified, frontmatter name). `dispatch-profile --agent <name>` evaluates the logical role's profile against a declared specialist's definition. Fixture-tested only; see [protocol](../plugin/docs/WORKFLOW.md) and [contract section 17](WORKFLOW_CONFIG_CONTRACT.md#17-schema-version-2-project-specialist-agents).
- `override <task-dir> --input <file>` records a user-instruction override ([contract section 4](WORKFLOW_CONFIG_CONTRACT.md#4-task-overrides-narrow-only)); `resume` and every other command re-apply recorded overrides and stop with `override-evidence-changed` if an instruction file changed. `resume` reports `overrides` (`applied` and `superseded`).
- `start-task.mjs` (the legacy CLI) calls the runtime start in a configured repository. `validate.mjs` exports `validatorProfiles(root)`: the loader's effective profiles for a configured root, otherwise the shared defaults; an invalid root configuration stops the CLI with a fixed first line. Its CLI (`npm run validate`) checks the inactive Dayflow templates against `templateProfiles(root)`: the root configuration when present, otherwise the Dayflow example's profiles (shared defaults merged per key with the example's `agents.profiles`), because the shared test-writer effort is medium while the templates and the example keep high.
- `ci-readiness` derives the workflow inventory from the files at the intended head (`tools/workflow/ci-inventory.mjs`, push triggers decided against the task's head branch); the bundle carries `decisions[]` only.
- Added coverage: `tests/legacy-cli.test.mjs`, `tests/validator-profiles.test.mjs`, `tests/override-runtime.test.mjs`, `tests/ci-inventory.test.mjs`, `tests/machine-local.test.mjs`, `tests/rename-compat.test.mjs`, `tests/legacy-capture.test.mjs`, `tests/dayflow-equality.test.mjs`, `tests/dayflow-live.test.mjs` (opt-in, needs `KORDRUN_DAYFLOW_CHECKOUT`) and the shared `tests/step5-fixtures.mjs`.
- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record and records what the call sent.
- Coverage: `tests/config-runtime.test.mjs` (RT-01 to RT-25), `tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`, `tests/verification.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-readiness.test.mjs`, `tests/dispatch-profile.test.mjs`, `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs` (fixtures only: no live configured dispatch ran through the new path) and [validation cases section 18](workflow-config/VALIDATION_CASES.md).

## Known limitations

- **Schema title.** The schema title still says "consumers not migrated". A test pins it, so this document and the contract carry the status.
- **Cleanup under Windows file locks.** The cleanup-failure paths of the temporary validation worktree are tested with simulated faults only; real Windows file-lock behaviour is untested.
- **Symlink tests.** Creating a file symlink needs privileges on some Windows machines. The test `P-10 a file symlink leaving the repository is path.outside-repository` and the F-4 symlink-loop test skip there (EPERM); the junction and directory-link cases still run. The looping-link path is then covered by reasoning only on such a host.
- **Git helpers.** The default adapter pins which `git` executable it starts on Windows, but git itself may still resolve its own helper programs.
- macOS is not supported. Host case-insensitivity for the root comparison is inferred from the path separator, which is right for Windows and Linux only.
- Credential detection is a heuristic.
- A path validated here can still change before a consumer uses it; the loader checks once per call. Link resolution, including the resolved `scratch-in-root` comparison, is a load-time snapshot: a link created or changed afterwards is not seen.
- Mounts that `realpath` does not expose (for example bind mounts) are not detected, so a scratch directory that reaches `tasks.root` through one is not flagged.
- On Windows the listing-based path walk does not resolve 8.3 short names, so a short-name spelling of an existing entry is not matched. This applies to every path field, not only the new checks.

## Not delivered

- Executing configured commands outside `verify run`: every other command renders them for the agent's shell tool and never executes them; `verify run` executes only committed version 2 argv, and the loader itself never executes a command.
- Changing the installed agent definitions from the configuration. `max_turns` cannot be sent as a parameter: the installed `maxTurns` is used only when it is no higher than the configured cap, otherwise the role is blocked, including when a task override lowers the cap (clarification C3). A full model ID or `inherit` works only when the installed definition declares it. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60) would block that role; the example is unchanged. Turn counts and stop reasons are not carried by any hook.
- YAML parsing of workflow files. Inventory facts come from a scanner for a documented subset ([contract section 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions)); other shapes need an audited decision. `additional_commands` in the verification decisions is still not an override. A resolution failure prints its diagnostics and is not recorded.
- Migration of existing stores and the installed `dayflow-*` service: nothing is copied or moved, and the legacy store and the Dayflow collector stay in use (roadmap step 9). Installer automation and packaging of the machine-local file are in steps 7 to 9.
- Known limits: a broken machine file at its default location stops hook capture even when `KORDRUN_AUDIT_HOME` is set (intended, never silent); `report` refuses an existing user-store folder without `layout.json` (pre-existing).
- Hosted Linux and Windows CI results and the live Dayflow and Claude observations of this change belong to the pull requests and the task audit. The Dayflow checkout checks (E-01 to E-10, V-07 against the live checkout) are opt-in tests; the active Dayflow file is on a separate Dayflow branch.

Coverage mapping: [validation cases section 18](workflow-config/VALIDATION_CASES.md).
