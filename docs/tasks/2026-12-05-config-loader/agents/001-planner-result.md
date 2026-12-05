# D001 planner result (verbatim report)

Harness note on receipt: the subagent output matched an instruction-shaped pattern ("settings-json",
from the AC-15 mention of comparing `.claude/settings.json` bytes). No directive was acted on.

---

# D001 planner report: plan draft for 2026-12-05-config-loader

I wrote no files. The plan draft is below for the coordinator to save. After it come the contradictions I found (with file:line evidence) and one material question.

Files I read: AGENTS.md, CLAUDE.md, README.md, the task brief and prompt (prompts/001.md, agents/001-planner-prompt.md), task.json and status.md, the contract, the schema, VALIDATION_CASES.md, both examples, roadmap step 5 and USER_WORKFLOWS.md, package.json, tools/workflow/{task-record, fingerprint, start-task, validate, plugin-runtime}.mjs, the relevant parts of agent-audit.mjs, audit-store.mjs and collector.mjs, tests/{package,plugin}.test.mjs, scripts/{pack,plugin-package}.mjs, .github/workflows/workflow-tools.yml, the plugin/agents frontmatter and provenance/dayflow-extraction.json. I ran no commands.

---

## Plan: configuration loader, resolver and validator (roadmap step 5, slice 1)

### 1. Goal
Add a small, documented, dependency-free API that loads, validates and resolves `kordrun.config.json` for an explicitly supplied repository root and target platform. Resolution combines the versioned shared defaults, the project file, explicit machine-local inputs and a task-override record. The API returns either a complete deep-frozen effective configuration with safe resolution metadata, or diagnostics only. Contract sections 1–8 and 10 are the source of truth.

### 2. Exclusions (from the request)
- No wiring into the launcher (`start-task.mjs`), bootstrap (`plugin-runtime.mjs`), recorder, fingerprint, validator profiles, skills, audit tools or the CI readiness evaluator.
- No active `kordrun.config.json` in Kordrun or Dayflow. Tests use temporary fixture repositories only.
- No execution of configured commands and no shell rendering (contract §7 PowerShell/POSIX strings).
- No resume-time audit integration and no writing of `config-resolution` records.
- No machine-local file format or discovery, and no renaming of `DAYFLOW_*` variables. The rename (contract §13 item 5) is deferred to a later step 5 slice; the request narrows scope here and does not conflict with the contract.
- No collector/service installation, permission or global settings changes, Dayflow migration, PostgreSQL, npm publication, releases or plugin updates.
- No edits to `plugin/**`, `templates/**`, `provenance/**`, the two examples, `.github/workflows/**`, `scripts/**`, or existing `tools/workflow/*.mjs`.

### 3. Assumptions and routine decisions
- **D-a. Plugin artifact.** The module lives in `tools/workflow/` and is shipped in the npm package only. It is not added to the plugin artifact (`scripts/plugin-package.mjs:11` runtimeFiles), for three reasons:
  1. No plugin consumer exists yet.
  2. The schema sits under `docs/`, which the artifact allowlist (`plugin-package.mjs:42`) does not include.
  3. Leaving `plugin/` and the seven runtime files untouched keeps the artifact `source_hash` identical. The installed plugin (`task.json` runtime_artifact `91de30a5…`) stays a matching no-op instead of hitting the "different version is installed" refusal (`plugin-package.mjs:85`). This becomes AC-17.
- **D-b. Schema validation.** A hand-written subset validator interprets the committed schema file `docs/workflow-config/project-config.v1.schema.json`, which is already in package `files` and in the package test at `tests/package.test.mjs:32`.
  - Supported keywords: `type`, `properties`, `additionalProperties` (boolean or schema), `required`, `enum`, `const`, `pattern` (compiled with the `u` flag), `minLength`, `minItems`, `uniqueItems`, `items`, `minimum`, `maximum`, `anyOf`, local `$ref` (`#/$defs/...`) and `propertyNames`.
  - Ignored annotations: `$schema`, `$comment`, `title`, `default`.
  - Any other keyword makes the validator throw (fails closed). A test asserts that the committed schema uses only supported keywords.
  - Why no dependency: the package has none (README.md:12), installation must stay offline, contract §1 already chose a hand-written scanner, and a full 2020-12 validator such as Ajv would add a dependency tree and still not supply source-ordered pointers or this project's diagnostic wording. No dependency is proposed.
- **D-c. Shared defaults.** The authoritative source is a new versioned data file, `tools/workflow/config-defaults.v1.json`.
  - It is added explicitly to package `files`; it is not placed in `docs/workflow-config/`, so hygiene case H-07 keeps holding.
  - It contains only fields the shared layer may set, plus limits and the task default delivery mode.
  - Drift is caught by tests, not by code generation (generation is a later consumer migration, contract §10). The defaults' seven profiles (model, effort, max_turns) must equal the `plugin/agents/*.md` frontmatter. Model and effort must equal the `tools/workflow/validate.mjs:10-15` constants. Limits must equal the schema `maximum` values (3 and 2). Fields must be shared-layer only.
- **D-d. Platform input.** `platform` is required: `'windows'`, `'linux'`, or any other string, which triggers the C-03 refusal. A helper maps Node's `process.platform`, but the loader never reads `process.platform` itself. `platform` selects command forms, Windows argument rules and the machine-local absolute-path rules. Filesystem behaviour is always the host's.
- **D-e. Repository root.** `repositoryRoot` is required and must be absolute. Its real path must equal the real path of `git rev-parse --show-toplevel` run there; otherwise the call throws a TypeError, because this is API misuse rather than a configuration diagnostic. The loader never uses `process.cwd()`, `homedir()` or the package install directory to locate the project. It reads only its own package assets (schema and defaults) relative to `import.meta.url`.
- **D-f. Git usage.** Git is injectable (`git(args, {cwd}) -> {status, stdout, stderr}`). The default adapter uses `execFileSync('git', …)` with `GIT_OPTIONAL_LOCKS=0` and `GIT_TERMINAL_PROMPT=0`. The allowlist is exactly four subcommands:
  - `rev-parse --show-toplevel`
  - `check-ref-format refs/heads/<name>` (the same form as `start-task.mjs:61`)
  - `check-ignore --quiet --no-index -- <scratch_dir>/kordrun-probe` (the same probe as `plugin-runtime.mjs:64`)
  - `symbolic-ref --quiet refs/remotes/<remote>/HEAD`, only when a task branch is supplied.

  The adapter throws on any other subcommand. Exit codes: check-ignore 0 means ignored and 1 means not ignored; anything else gives the diagnostic "could not verify" (an error). If the remote HEAD is unresolved (status 1), the branch-refusal rule still applies the other names, a warning `git.remote-head-unknown` is emitted, and the result records `remote_head_default: null`. This mirrors `start-task.mjs:83-85`.
- **D-g. Machine-local inputs.** All four tiers are explicit inputs. The persistent file is represented only as already-decoded entries keyed by the contract's logical `/machine/*` pointers, so no file format or key names are invented. Flags are limited to the two the contract names (`--data-dir` → `/machine/audit_data_dir`, `--install-dir` → `/machine/collector_install_dir`). Environment names are limited to `DAYFLOW_AUDIT_HOME` and `DAYFLOW_COLLECTOR_HOME`, read only from the supplied `env` object. An empty-string variable counts as unset, matching `agent-audit.mjs:325`. Built-in defaults are a caller input. `defaultMachineLocal({platform, env, home})` returns only `/machine/audit_data_dir`, using the existing pure `defaultDataDir` (`audit-store.mjs:43-50`), the only default contract §5 states. Collector and Claude-executable defaults are not computed (see contradiction C-1). `CLAUDE_CODE_*` variables are never read (M-04).
- **D-h. Task evidence verification.** The API checks the following:
  - `task.path` must be `<tasks.root>/<YYYY-MM-DD-slug>` (slug at most 60 characters). If it lies outside `tasks.root`, the error uses the exact L-04 text.
  - `<task.path>/task.json` must exist as a contained regular file. It is parsed with the strict parser, and its `id` must equal the directory name.
  - `evidence` is required for every entry (T-11) and must pass the project path rules.
  - For `launch-argument`, evidence must equal `<task.path>/task.json`. For `/task/workflow`, `/task/branch` and `/task/base`, the value must equal task.json's `workflow`, `branch` and `base_ref` respectively ("resolved-value consistency only"; raw launch arguments are not yet recorded, contract §4 line 99).
  - For `user-instruction`, evidence must be an existing contained regular file inside the task directory other than `task.json`, `status.md`, `agents/execution.md` or `records/**`.
  - The loader cannot verify that the file actually contains the instruction. The resolution records `evidence_verification: "presence-and-consistency"`.
  - `branch_mode` is read from task.json and drives X-03.
- **D-i. Overlapping rules.** Rules listed both in §3 and in §6 (command references, scratch_dir inside the root) are reported in the cross-field phase in §6 order (contradiction C-3).
- **D-j. Unsupported platform.** This is checked first and is the sole diagnostic, reported as `<projectFile>:/: unsupported platform '<name>'; expected windows or linux; fix …`.
- **D-k. Root pointer.** The document root is rendered `/` as D-02 requires. All other pointers follow RFC 6901 (D-06).
- **D-l. Project file.** The default is `kordrun.config.json`. An optional repository-relative `projectFile` override supports the D-05 "set its name" fix and fixtures. The file must be a regular non-link file of at most 1 MiB.
- **D-m. Credential-shaped project strings.** These produce warnings, never errors (contract §9 line 175, K-01/K-02). D-07's "error" outcome applies to the wrong-typed value, and its no-echo requirement applies to both cases (contradiction C-4).
- **D-n. Branch-refusal comparisons.** Comparisons against main, master, the default branch, the remote HEAD default, protected branches, HEAD and the `<remote>/` and `refs/` prefixes are case-insensitive. This is a superset of `start-task.mjs:54,85`, and no valid X-04 case becomes invalid.
- **D-o. `/task/extra_verification` sources.** Either source is accepted, because contract §4 restricts neither.
- **D-p. Later task entries.** For each pointer, the later entry wins only if it is still a valid narrowing of the resolved lower layers. Superseded entries go to `superseded_overrides[]`. A second entry for branch, base or workflow is the L-01 error.

### 4. Public API (settled interface for the test writer)

`tools/workflow/config-loader.mjs`:
```js
export const PROJECT_CONFIG_FILE = 'kordrun.config.json';
export const SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1]);
export const SUPPORTED_PLATFORMS = Object.freeze(['windows', 'linux']);
export function platformFromNode(nodePlatform)          // 'win32'->'windows', 'linux'->'linux', else returns input unchanged
export function defaultMachineLocal({ platform, env, home }) // { '/machine/audit_data_dir': <abs path> }
export function sourceHash(bytesOrText)                   // sha256-utf8-lf-v1 hex: fatal UTF-8 decode, BOM kept, CRLF->LF
export function formatDiagnostic(diagnostic)              // '<source>:<pointer>: <problem>; expected <x>; fix <y>'
export function loadConfig(options)                       // synchronous
export function resolveCommandArgv(config, commandId, extraArgs = []) // pure; no rendering/execution
```
`loadConfig(options)`:
```js
{
  repositoryRoot,            // absolute; must equal git toplevel (TypeError otherwise)
  platform,                  // required string
  projectFile = 'kordrun.config.json', // repo-relative POSIX
  machineLocal = {
    flags: { '--data-dir'?: string, '--install-dir'?: string },
    env: { [name]: string | undefined },          // explicit; process.env never read
    file: { entries: [{ pointer, value }] } | null, // already decoded; format deferred
    defaults: { '/machine/...': string },          // explicit built-in defaults
  },
  task = undefined | {
    path,                                          // '<tasks.root>/<task-id>'
    overrides: [{ pointer, value, source, evidence }], // chronological
  },
  git = defaultGitAdapter,   // (args, { cwd }) => { status, stdout, stderr }
}
```
Result:
```js
// success
{ ok: true, config, resolution, diagnostics: [], warnings: [...] }   // config & resolution deep-frozen
// failure (invalid input never yields a usable partial configuration)
{ ok: false, config: null, resolution: null, diagnostics: [...], warnings: [...] }
```
- `config` contains:
  - the merged project-shaped settings with every default applied (`repository.remote`, `protected_branches`, prefixes, `tasks.new_task.base` derived as `<remote>/<default_branch>`, `commands`, `verification`, `ci` or null, `manual_acceptance`, `docs`, `agents.profiles` for all seven roles, `concurrency`);
  - `task: { workflow, branch, base, delivery_mode ('pull-request' | 'local-commit'), extra_verification }`;
  - `resolved_commands: { <id>: { argv, cwd, exclusive_group, extra_args, description } }` for the target platform, with cwd repository-relative;
  - `machine: { audit_data_dir, collector_install_dir, claude_executable }` in clear text, or null;
  - `profiles: { configured, effective }`, where configured is project over shared and effective adds the task overrides.
- `resolution` is audit-facing and safe. It contains: `schema_version`, `project_id`, `repository_slug`, `platform`, `task_id` (or null), `shared_defaults: { version, label: 'shared:<package version>', algorithm, sha256 }`, `sources: [{ layer, label, algorithm, sha256 | null }]`, `effective`, `configured_profiles`, `applied_overrides`, `superseded_overrides`, `evidence_verification` and `remote_head_default`.
  - `sources` covers shared, project, every machine-local source used (with `sha256: null`, since values are not hashed) and every task evidence file (hashed).
  - `effective` mirrors `config`, but machine values and credential-shaped strings are replaced by `"<redacted>"`.
  - `applied_overrides` entries have the shape `{ layer, pointer, value | '<redacted>', source, evidence }`, using contract §5 labels and `evidence: null` for machine-local entries.
  - It contains no absolute paths and no `requested_*` or `observed_*` fields.
- Diagnostic object: `{ severity: 'error' | 'warning', code, layer, source, pointer, problem, expected, fix, related: [{ layer, source, pointer }], message }`, where `message = formatDiagnostic(d)`.
- Stable codes, which test assertions may rely on: `platform.unsupported`, `file.missing`, `file.not-regular`, `file.too-large`, `parse.utf8`, `parse.syntax`, `parse.duplicate-key`, `parse.root-type`, `version.missing`, `version.type`, `version.unsupported`, `schema.required`, `schema.any-of-required`, `schema.type`, `schema.unknown-key`, `schema.enum`, `schema.const`, `schema.pattern`, `schema.min-length`, `schema.min-items`, `schema.unique-items`, `schema.minimum`, `schema.maximum`, `schema.property-name`, `id.duplicate`, `path.rule`, `path.outside-repository`, `path.case-mismatch`, `path.missing`, `path.not-file`, `path.not-directory`, `ref.format`, `scratch.not-ignored`, `git.unverifiable`, `command.no-argv`, `arg.windows-quote`, `arg.windows-trailing-backslash`, `arg.batch-metachar`, `arg.extra-not-allowed`, `machine.layer-forbidden`, `machine.unknown-pointer`, `machine.not-absolute`, `task.forbidden-field`, `task.unknown-field`, `task.source`, `task.evidence`, `task.evidence-mismatch`, `task.value`, `task.cap-exceeded`, `task.fixed-field`, `task.outside-root`, `cross.concurrency`, `cross.bug-prefix`, `cross.base-reuse`, `cross.branch-refused`, `cross.unknown-command`, `cross.scratch-in-root`, `credential.suspected` (warning), `git.remote-head-unknown` (warning).
- Wording assertions are limited to the contract-mandated substrings: "the task layer cannot set this field", "branch/base/workflow are fixed for this task; start a new task", "--base is only for a new branch", "resolves outside the repository", "not allowed in the machine-local layer", "looks like a credential", the L-04 sentence, "supported: 1", "required", "at least one of".

`tools/workflow/config-json.mjs` (direct unit tests allowed):
```js
export function decodeUtf8(bytes)   // { ok, text, bom: boolean, error?: { byteOffset } }; fatal decoder, one leading BOM stripped
export function parseJson(text)     // { ok, value, positions: Map<pointer, { key?: offset, value: offset }>, errors: [{ code, pointer, line, column, problem, expected, fix }] }
export function escapePointerSegment(segment), joinPointer(segments)
```
- `parseJson` is a hand-written RFC 8259 scanner: duplicate keys rejected at every depth; null-prototype objects (so `__proto__` is an ordinary key); numbers via `Number()` (so `1.0` gives 1, R-05); 1-based line and column; a comment-specific hint telling the user to use `$comment`.

`tools/workflow/config-schema.mjs`: `export const SUPPORTED_SCHEMA_KEYWORDS` and `export function validateAgainstSchema(schema, value, positions)` (internal use; the test writer may import only `SUPPORTED_SCHEMA_KEYWORDS`).

### 5. Diagnostic model (contract §8)
- **Format:** `<source>:<pointer>: <problem>; expected <x>; fix <y>`. Syntax problems include `line L, column C`. Conflicts name both pointers and layers in `problem` and in `related`.
- **Source labels:** the project file's repository path; `machine-local-file`, `env:<NAME>`, `flag:<flag>`, `default`; `task:launch-argument` or `task:<evidence path>`; `shared:<package version>`. A cross-field diagnostic uses the label of the higher-precedence operand as `source` and lists the other operand in `related`.
- **Short-circuits, in order:**
  1. Unsupported platform: sole diagnostic.
  2. Project file missing, not a regular file or too large: sole diagnostic.
  3. Invalid UTF-8, syntax error, duplicate key or non-object root: parse diagnostics only.
  4. `schema_version` missing, non-integer or unsupported: sole diagnostic.
- **Otherwise all errors are collected, in phases:**
  - (a) Project file: schema and semantic errors sorted by the source offset of the offending key or value. A missing key sorts at its parent's opening offset. Ties go by emission sequence, then pointer.
  - (b) Machine-local: file entries in entry order, then the environment (audit, then collector), then flags (`--data-dir`, then `--install-dir`).
  - (c) Task overrides in entry order.
  - (d) Cross-field rules in §6 order: concurrency, bug prefix, base with reuse, branch refusal, unknown command references (rules in document order, then `extra_verification` index), scratch inside root.
- **Cascade suppression:** a node that fails a type check is not descended into. A semantic or cross-field rule runs only if every operand it reads passed its own checks.
- **Warnings** (credential, remote-head-unknown) are returned separately in document order and never block.
- **Redaction:**
  - Machine-local values never appear in diagnostics, warnings or `resolution`.
  - Credential-shaped strings, and pointer segments that are credential-shaped, are rendered `<redacted>`.
  - Free-text project strings (argv elements, paths, descriptions, `applies_when`) are never echoed. Problems describe the defect instead (for example "path contains '..'").
  - Only integers, booleans, enum values and schema-valid identifier, branch or prefix strings that are not credential-shaped may be echoed, as contract examples (c) and (i) do.
- **Determinism:** identical inputs give byte-identical `diagnostics`, `warnings` and `resolution` across repeated runs and across Linux and Windows hosts for host-independent fixtures.

### 6. Merge, defaults, overrides and cross-field design
- **Shared defaults file** (`config-defaults.v1.json`), §3 and §11(a):
  ```json
  { "defaults_version": 1, "schema_version": 1,
    "values": { "repository": { "remote": "origin", "protected_branches": [] },
      "tasks": { "branch_prefixes": { "feature": "feat/", "bug": "bug/" } },
      "agents": { "profiles": { "planner": {"model":"opus","effort":"high","max_turns":30}, "plan-critic": {"model":"opus","effort":"xhigh","max_turns":25}, "implementer": {"model":"opus","effort":"high","max_turns":80}, "test-writer": {"model":"sonnet","effort":"high","max_turns":60}, "code-reviewer": {"model":"opus","effort":"xhigh","max_turns":40}, "docs-updater": {"model":"sonnet","effort":"medium","max_turns":30}, "bug-investigator": {"model":"opus","effort":"xhigh","max_turns":50} } },
      "concurrency": { "max_active_agents": 3, "max_implementers": 2 } },
    "limits": { "concurrency": { "max_active_agents": 3, "max_implementers": 2 } },
    "task": { "delivery_mode": "pull-request" } }
  ```
  - Values come from the `plugin/agents/*.md` frontmatter, which equals the Dayflow example profiles.
  - The loader parses this file with its own strict parser at first use. If it is invalid, the loader throws, because that is an installation defect.
  - Non-shared fields fall back to the schema defaults: `commands {}`, `verification.rules []`, `manual_acceptance []`, `docs []`, `ci` none, and `tasks.new_task.base` derived.
- **Project over shared (§2):** scalars replace, objects merge per key (profiles per role and per key, `branch_prefixes` per key), arrays replace whole, `commands` merge per ID with each command replaced whole. `null` is rejected by the schema type check (O-04).
- **Resolved command form (§7):** argv is the variant's argv, else the base argv. cwd is the variant's cwd, else the base cwd, else `.`. A missing argv is `command.no-argv`, naming the command and OS (C-01a, C-02).
- **Argument rules (§7):** non-empty and free of control characters (enforced by the schema). For `windows`, any element containing `"` or ending in `\` is rejected. If a0's basename ends in `.bat` or `.cmd` (case-insensitive) or has no extension, any element containing `% ! ^ & | < > "` is rejected. `resolveCommandArgv` refuses extra arguments when `extra_args` is false and checks appended elements with the same rules (C-11).
- **Machine-local (§5):** precedence is flag, then environment, then file, then default, for each `/machine/*` pointer. A relative or `~` environment value is an error, not a fallback (M-02). Absolute native means `win32.isAbsolute` with a drive letter or UNC on `windows`, and `posix.isAbsolute` on `linux`; `~` and `%VAR%`/`$VAR` are never expanded. A file entry outside `/machine/` gives `machine.layer-forbidden` at that pointer (O-01, example d). An unknown `/machine/x` gives `machine.unknown-pointer`.
- **Task (§4):**
  - Pointer allowlist and allowed sources:

    | Pointer | Allowed source | Rule |
    |---|---|---|
    | `/task/branch`, `/task/base`, `/task/workflow` | launch-argument only | fixed for the task |
    | `/task/delivery_mode` | user-instruction only | value must be `local-commit` |
    | `/task/extra_verification` | either | array of IDs; union and de-duplication |
    | `/concurrency/max_active_agents`, `/concurrency/max_implementers`, `/agents/profiles/<role>/max_turns` | either | cap: at most the resolved lower-layer value and the shared limit |
    | `/agents/profiles/<role>/model`, `/agents/profiles/<role>/effort` | user-instruction only | — |

  - Any other known project pointer gives `task.forbidden-field` ("the task layer cannot set this field"; the fix for `/verification/rules` points to `/task/extra_verification`). Unknown pointers such as `/task/merge` or `/task/skip_critique` give `task.unknown-field`.
  - A source value other than the two gives `task.source`. Task values are validated with the same schema fragments (branch pattern plus check-ref-format, enum, id pattern; `!x` fails the pattern).
- **Cross-field (§6):**
  - `max_implementers ≤ max_active_agents` after all layers, naming both pointers and layers; nothing is clamped.
  - The bug workflow requires the branch to start with the resolved bug prefix.
  - `/task/base` with `branch_mode` other than `new` is an error.
  - Branch refusal (D-n), using the configured remote and its HEAD.
  - Command references exist (X-05 pointer `/verification/rules/<n>/commands/<m>`; `extra_verification` reported by element index).
  - `scratch_dir` is neither equal to nor inside `tasks.root`.
- **Project semantic rules (§2, §3):**
  - IDs are unique; the diagnostic sits at the second occurrence and names both.
  - check-ref-format applies to `default_branch`, `protected_branches[]`, `new_task.base` and `branch_prefixes` (`<prefix>x`).
  - Loader path rules apply on every OS: `:`, a trailing `.` or space, and reserved device names with or without an extension.
  - Each configured path is walked segment by segment against the host filesystem: each existing segment must match a directory entry exactly (`path.case-mismatch` if it matches only case-insensitively), and the real path of the deepest existing segment must stay inside the real path of the root (`path.outside-repository`, covering symlinks and junctions).
  - `docs[].path` and `procedure` must be existing regular files. Each resolved cwd must be an existing directory.
  - `tasks.root` and `scratch_dir` need not exist.
  - `scratch_dir` must be ignored by git.
  - `~` is literal.
- **Credential heuristic** (warnings over every project string, including keys): GitHub classic (`gh[pousr]_` followed by at least 36 characters), `github_pat_`, `AKIA`/`ASIA` followed by 16 characters, `Bearer` followed by at least 20 characters, URL userinfo `scheme://user:pass@`, `--token=`, `--password=`, `--secret=` with a value, `-----BEGIN … PRIVATE KEY-----`, and three-part `eyJ…` JWTs. A 64-hex digest and `--tests 'app.dayflow.task.*'` must not warn. Test samples are built from parts at run time.

### 7. Code map and ownership (disjoint; settled interface = section 4)

| Owner | Files |
|---|---|
| Implementer | `tools/workflow/config-json.mjs`, `tools/workflow/config-schema.mjs`, `tools/workflow/config-loader.mjs`, `tools/workflow/config-defaults.v1.json` (all new), and `package.json` (add `tools/workflow/config-defaults.v1.json` to `files`; append `tests/config-json.test.mjs tests/config-loader.test.mjs` to the `test` script; no other change) |
| Test writer | `tests/config-json.test.mjs`, `tests/config-loader.test.mjs`, `tests/config-fixtures.mjs` (helper: temporary git repositories, example copies, task directories, a recording fake git, cleanup guard like `tests/plugin.test.mjs:14-22`), and `tests/package.test.mjs` (packaging assertions plus an offline-installed import smoke) |
| Docs updater (after interface review) | `README.md`, `AGENTS.md`, `CLAUDE.md`, new `docs/CONFIG_LOADER.md`, `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/workflow-config/VALIDATION_CASES.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `docs/USER_WORKFLOWS.md`, `docs/EXTRACTION.md` (if wording is stale), and the schema annotations only if Q1 is answered (a) |
| Coordinator | `docs/tasks/2026-12-05-config-loader/**` |
| Off-limits | `plugin/**`, `templates/**`, `provenance/**`, `docs/workflow-config/examples/**`, `scripts/**`, `.github/workflows/**`, existing `tools/workflow/*.mjs` |

The implementer may import `defaultDataDir` from `audit-store.mjs` without modifying it. The implementer and test writer can run in parallel. The test writer codes against section 4 and runs focused tests once the implementer's modules land.

### 8. Acceptance criteria
- **AC-1 API boundary.** The exports and shapes are exactly as in section 4.
  - A non-absolute root, or a root other than the git toplevel, throws a TypeError.
  - The loader never derives project location, platform or machine values from `process.cwd()`, `process.platform`, `process.env`, `homedir()` or the install directory. This is checked by a static scan of the three modules, allowing only the default git adapter's environment spread.
  - `ok: false` always comes with `config: null` and `resolution: null`. Success objects are deep-frozen.
- **AC-2 Decoding and parsing.**
  - Fatal UTF-8 with one leading BOM accepted and stripped; a second BOM is a syntax error. CRLF is valid.
  - Invalid UTF-8, trailing commas, `//` and `/* */` comments (fix `$comment`), empty files, `NaN`, and duplicate keys at any depth (including command IDs) produce parse diagnostics only, with line and column or pointer.
  - A root array, `null` or string gives `parse.root-type` at `/`.
  - A missing file gives the D-05 diagnostic. A link, non-regular file or file over 1 MiB gives a sole diagnostic.
  - `__proto__` and `constructor` keys are handled safely and reported as unknown keys.
- **AC-3 Version (R-01–R-05).** Missing, non-integer (`"1"`, `1.5`, `null`, `true`) or unsupported (`2`, `0`, `-1`) versions each give a sole diagnostic naming the supported set (1) with no migration guessed, even with other invalid fields present. `1.0` is valid.
- **AC-4 Schema.** Validation is driven by the committed schema file. The keyword allowlist fails closed and the committed schema passes it. Every S-01–S-06 and S-09 fragment, plus G-01, G-02, K-04, O-02 and O-04, fails at the expected pointer and code. V-03, V-04a-b, V-05, V-06 and V-10 are valid.
- **AC-5 Project semantics.**
  - Rule IDs and manual IDs: a duplicate fails at the second occurrence and names both pointers (S-07).
  - Branch names that the schema accepts but git rejects (`a.lock`, `a//b`, trailing `/`) fail check-ref-format (S-10).
  - A missing docs path or procedure is an error (S-11). A scratch directory git does not ignore is an error (S-08).
  - P-08 forms are rejected on every platform value. P-08d (`~/x`) is valid.
  - A symlink or junction escape, and case-only differences, are rejected (P-10).
  - A missing cwd, or a cwd that is a file, is an error (C-17, load-time part).
- **AC-6 Platform and command forms.** Platforms other than windows and linux give one sole diagnostic (C-03). Field-by-field resolution works (C-01). A cwd-only variant without argv is an error (C-01a). A command with only a windows form, loaded for linux, is an error. Both examples resolve on both platforms (C-02).
- **AC-7 Arguments.** C-08 and C-09a-e are rejected (schema). C-10a-g and C-10h are rejected on windows for batch-capable a0 (`.bat`, `.cmd` in any case, or extensionless). C-10i is valid (`.exe`, the linux variant, `*` and spaces). C-14 is rejected on windows for every target and accepted on linux. `resolveCommandArgv` covers C-11 (refusal, one separate element, same rules). `exclusive_group` is preserved.
- **AC-8 Shared defaults and merge.**
  - The defaults file is versioned, covers all seven roles and contains only shared-layer fields.
  - Drift tests compare it with the plugin/agents frontmatter, the `validate.mjs` profile constants and the schema maxima.
  - V-11 defaults are applied, and O-03 merge semantics hold (scalar replace, per-key prefixes, whole-array replace with main and master still refused, inclusive caps).
  - The `shared:<version>` label and defaults hash appear in `resolution`.
- **AC-9 Machine-local.** M-01 is covered for every tier combination, with labels and `<redacted>`. M-02 (a relative environment value) is an error, not a fallback. P-11 cases (relative, `~/x`, `%LOCALAPPDATA%\x`, a drive path on linux, a rooted path without a drive on windows) are errors, and P-12 is valid. O-01 is reported at the project pointer. M-04 (the configuration is unchanged by `CLAUDE_CODE_*`) holds. M-03 (a canary value) appears in no output.
- **AC-10 Task layer.** T-01 to T-11 hold as specified, with the evidence rules from D-h. L-01 (a second branch, base or workflow entry) and L-02 (a later narrowing wins, a raise is an error, superseded values are recorded) hold. A task path outside `tasks.root` gives the exact L-04 sentence. `configured` profiles stay unchanged while `effective` and `applied_overrides` reflect a user-instruction model or effort change.
- **AC-11 Cross-field.** X-01 to X-06 give the expected outcomes, naming both pointers and layers, with no clamping. X-07 (three errors across two layers) returns all three in deterministic phase order with no configuration.
- **AC-12 Diagnostics.**
  - Standard format and stable codes.
  - Phase and offset ordering as in section 5 (D-01).
  - RFC 6901 escaping `~0`/`~1` and zero-based indices (D-06).
  - No echo of machine-local, credential-shaped or free-text values (D-07).
  - Byte-identical output on repeated runs.
- **AC-13 Credentials.** K-01a-h each give a warning with pointer and element index, and the value is absent. K-02 benign look-alikes give no warning, and a false positive never blocks. For K-03, a canary in argv or in an override value is absent from diagnostics, warnings, `JSON.stringify(resolution)` and stdout/stderr, and is `<redacted>` in `resolution.effective` and `applied_overrides`.
- **AC-14 Resolution metadata.** A-01 shape (excluding record writing). A-02 vectors: CRLF and LF hash identically, a BOM is kept in the hash, and a one-character change alters it. A-03 labels and pointers, with `evidence: null`. A-04: `configured` and `effective` are separate, and no `requested_*` or `observed_*` is produced. A-05: there is no resolution on failure. A-06: warnings are present in the result. No absolute host path appears anywhere in `resolution`.
- **AC-15 Isolation and examples.** Both examples, copied as `kordrun.config.json` into temporary git repositories with their referenced files and directories and ignored scratch paths, are valid for windows and linux (V-01, V-02, V-08, V-09). The resolved Dayflow values equal today's constants: `docs/tasks`, `.dayflow`, `feat/`, `bug/`, `main`, `origin`, `origin/main`, the three CI names, the seven profiles, and 3/2 (V-07 loader part).
  - Nothing is executed (C-16): a fixture command whose argv would create a marker file leaves no marker, and the recording fake git sees only allowlisted subcommands.
  - The repository is not mutated (G-03 load part): `git status --porcelain`, the bytes of `.git/HEAD`, `.git/index` and `.git/config`, and the bytes of `.claude/settings.json` are identical before and after loading.
- **AC-16 Package.** The packed files include the three modules, the defaults JSON and the schema, and exclude `docs/tasks/`. An offline install from the tarball can import the installed `config-loader.mjs` and validate a fixture configuration in a temporary repository. `private: true` holds, there are no lifecycle scripts, and no `dependencies` or `devDependencies` are added.
- **AC-17 Bootstrap preserved.** All existing tests pass unchanged. `plugin-runtime.mjs` still refuses `kordrun.config.json` (`tests/plugin.test.mjs:92,97`). `npm run plugin:build` on the head yields the same digest as on base `9fb106b`. No `kordrun.config.json` exists in the Kordrun repository.
- **AC-18 CI.** The new test files are in `npm test` and therefore in `npm run check`. The Linux and Windows "Workflow tooling checks" pass on the PR head.
- **AC-19 Documentation.** The documentation describes an implemented loader API with unmigrated consumers. Nothing describes launcher or bootstrap consumption, rendering or `config-resolution` recording as operational. Provenance and historical audits are unchanged.

### 9. Validation-case mapping

| Group | AC or deferral |
|---|---|
| V-01–V-06, V-08–V-11 | AC-4, AC-8, AC-15 |
| V-07 | AC-15 (loader values); consumer equality → **consumer** (AT-03) |
| S-01–S-06, S-09 | AC-4 |
| S-07, S-08, S-10, S-11 | AC-5 |
| R-01–R-05 | AC-3 |
| P-01–P-07, P-09 | AC-4; P-08, P-10 → AC-5; P-11, P-12 → AC-9 |
| C-01, C-01a, C-02, C-03 | AC-6 |
| C-08, C-09, C-10a-i, C-11, C-14 | AC-7 |
| C-12 | AC-7 (preserved); serialization → **consumer** |
| C-16 | AC-15 |
| C-17 | AC-5 (load error); rendered-line behaviour → **shell** |
| C-05, C-06, C-07, C-07b, C-13, C-15 | **shell** (rendering and real-shell probes, AT-07/AT-08) |
| O-01–O-04 | AC-4, AC-8, AC-9 |
| M-01–M-04 | AC-9; "old names read after rename" → **consumer/migration** (rename deferred) |
| T-01–T-11 | AC-10; T-07 `requested_*` and T-08 task-end text → **consumer/launcher** |
| X-01–X-07 | AC-11 |
| L-01, L-02 | AC-10; L-04 → AC-10 (API check), record and resume part → **resume/audit**; L-03 → **launcher**; L-05, L-06 → **resume/audit** |
| K-01–K-04 | AC-13, AC-4 |
| G-01, G-02 | AC-4; G-03 → AC-15 (load), rendering → **shell**; G-04 → **design-hygiene already executed** |
| Q-01–Q-11 | **GitHub** (CI readiness evaluator, AT-10) |
| A-01, A-03, A-05, A-06 | AC-14 (in-memory); record writing → **resume/audit** |
| A-02 | AC-14 |
| A-04 | AC-14 (configured vs effective); requested/observed → **consumer/audit** |
| A-07 | AC-17 (unchanged now); per-migration → **consumer** |
| D-01–D-07 | AC-2, AC-12 |
| H-01–H-13, E-01–E-10 | **design-hygiene already executed**; re-covered by the real loader where cheap: V-01/V-02 (AC-15), H-03 keyword allowlist (AC-4), E-06 profiles (AC-8). H-05 ("nothing under tools/ references the schema") is intentionally superseded by the loader; VALIDATION_CASES must note this. **Service**: none in this slice (machine-local file format, F-03/F-05). |

### 10. Verification plan
- **During development:** `node --test tests/config-json.test.mjs tests/config-loader.test.mjs` and `node tools/workflow/validate.mjs`. The implementer may run ad-hoc scratch checks outside the repository.
- **Once on stable content (after review fixes):** `npm run check`, which covers validation, all existing tests, the new tests and the package test (npm pack offline plus an isolated offline install). Run it on the Windows development machine. Rerun only the affected focused tests after later edits, unless shared modules change.
- **Packaging:** `npm pack --dry-run --json --ignore-scripts --offline` file-list inspection (also asserted in the package test). Optionally `npm run pack:local`.
- **Plugin invariance:** record `node scripts/plugin-package.mjs build` digest on the head and compare it with the installed base artifact `source_hash` (`91de30a5…`, task.json). Use a temporary output directory if `dist/` is a concern; `dist` is git-ignored.
- **CI:** no workflow change. `.github/workflows/workflow-tools.yml:59` runs `npm run check` on ubuntu-24.04 and windows-2025 with Node 22.
- **Windows and Linux test notes:**
  - Use directory junctions (`symlinkSync(target, path, 'junction')`) on Windows for escape tests. File symlinks are skipped only on `EPERM`, with the reason recorded.
  - CRLF fixtures are written explicitly (CI sets `core.autocrlf false`).
  - Fixtures resolve both platform values on both hosts.
  - Case-mismatch is detected through directory listings, so it behaves the same on case-sensitive and case-insensitive filesystems.
  - Git (no network) creates temporary repositories, with author environment variables as in `tests/plugin.test.mjs:24`.
  - Temporary directories are removed with a guarded `rmSync`.
- **Timing and tokens:** record what the recorder or telemetry captures; anything else is unavailable.

### 11. Documentation changes (docs updater)
- `README.md`: status and layout. The loader API exists in `tools/workflow/`; no launcher, bootstrap or skill consumes `kordrun.config.json`.
- `AGENTS.md` line 36 and `CLAUDE.md` ("The config loader is not implemented"): update consistently. The bootstrap still refuses active config until consumers are migrated.
- `docs/USER_WORKFLOWS.md` line 54: same distinction.
- `docs/CONFIG_LOADER.md` (new; shipped by `docs/*.md`): API, inputs, outputs, diagnostic codes and order, redaction, evidence verification limits, machine-local input model, unmigrated consumers, and deferred items.
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: status line (line 5) and table (line 9) updated to "loader slice implemented; consumers not migrated", a step 5 progress note in §13, and a short "Implementation decisions" list (D-d, D-g, D-h, D-i, D-j, D-k, D-m, D-n, D-o, C-1). The normative rules stay unchanged.
- `docs/workflow-config/VALIDATION_CASES.md`: banner update and an appended coverage section reproducing the section 9 mapping (committed tests and named deferrals), including the H-05 supersession. Existing rows are not rewritten.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: line 4 status, a step 5 progress note, and the reference at line 108.
- `docs/EXTRACTION.md` lines 14 and 36: adjust only if they state that no loader exists.
- `provenance/dayflow-extraction.json`: not edited.

---

## Contract contradictions and gaps (evidence)
- **C-1. The Claude-executable machine-local value has no flag, variable or absolute default.**
  - Contract §2 requires machine-local paths to be absolute (WORKFLOW_CONFIG_CONTRACT.md:43).
  - §5 lists `/machine/claude_executable` (line 130) but names flags and variables only for the data and install directories (lines 116-117), and gives a built-in default only for the audit directory (line 119).
  - Today's launcher default is the bare `claude.exe`/`claude` (start-task.mjs:33), which is not absolute.
  - The collector default exists in code (collector.mjs:854-861) but not in the contract.
  - Decision: the value is resolvable only from an explicit file entry or caller default; collector and Claude defaults are not computed. Not asked, because nothing consumes these values in this slice.
- **C-2. Platform refusal versus the §8 short-circuits.** §7 requires "one diagnostic naming the OS" (line 151), while §8 defines short-circuits only for parse and version (line 169). Decision D-j: the platform check comes first and is the sole diagnostic.
- **C-3. Rules listed in both §3 and §6.** Command references and scratch inside root are §3 validator rules (lines 89, 92) and §6 cross-field rules (lines 142-143). The §8 ordering (line 169) differs depending on the classification. Decision D-i: the §6 phase.
- **C-4. D-07 outcome versus §9.** D-07 lists "credential-shaped value" with outcome error (VALIDATION_CASES.md:233), while §9 and K-01/K-02 say warning, never block (contract:175; VALIDATION_CASES.md:183-184). Decision D-m.
- **C-5. Root pointer.** The `/` root pointer (VALIDATION_CASES.md:228) collides with RFC 6901, where `/` addresses the key `""` (D-06, :232). Decision D-k. A root `""` key is still an unknown-key error.
- **C-6. Rename timing (coordinator observation 1).** §5 and §13 schedule the `DAYFLOW_*` rename in step 5 (contract:132, :265); the request forbids it in this task (prompts/001.md:27). This is not a conflict: step 5 spans several slices. The rename is deferred.
- **C-7. Stale "design only" text after this PR.** The schema `title` and root `$comment` say "Design only; not implemented. No workflow tool reads this schema" (schema:3-4), which becomes false once the loader reads it. The schema hash is pinned in provenance (provenance/dayflow-extraction.json:203-207), although no test enforces that pin. See Q1.

## Clarification question (material policy only)

**Q1. May this PR edit the annotations of the approved schema file?**
- (a) Edit only the `title` and root `$comment` to "Schema v1, read by the loader in tools/workflow/config-loader.mjs; consumers not migrated". Keywords and the field set stay unchanged (a test asserts the keyword set), and the provenance file is left as the record of the extraction state.
- (b) Keep the schema and both examples byte-identical to the extraction, and correct the status only in the contract, VALIDATION_CASES and CONFIG_LOADER.md.

Recommendation: (a). The shipped schema would otherwise state something false, and contract §8 requires a new schema version only for field-set changes. The examples stay byte-identical either way; their "no workflow tool reads this file" remains true because no tool reads them at an active path.

I decided all other choices raised in the coordinator's observations (D-a to D-p above); none needs approval.

## Uncertainty
- I have not tested whether every schema `pattern` compiles under the `u` flag in Node 22 (for example the `\-` inside the model character class). The implementer must confirm this; the fallback is per-pattern compilation without `u`, with a test.
- The plugin-digest invariance in AC-17 assumes no edits to `plugin/**` or the seven runtime files. Any later change there must re-evaluate the upgrade refusal at `plugin-package.mjs:85`.
