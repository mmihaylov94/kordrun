# D004 implementer result (verbatim report)

---

## D004 implementer report: loader implementation

The loader, schema validator, JSON parser and shared-defaults file are in place, and so are the package.json and schema-string edits. Ad-hoc smoke checks pass. These include the exact D-01 and X-07 golden strings and both examples loading for windows and linux in real temporary git repositories. I did not run `npm test`, `npm run check` or the test writer's tests, so there is no shared-check result yet.

### Files changed (only my owned files)
- New: `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-json.mjs`
- New: `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-schema.mjs`
- New: `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs`
- New: `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-defaults.v1.json` (content exactly as in D001 §6, no `$comment`).
- `C:/Users/mmiha/Programming/kordrun/package.json`: added `tools/workflow/config-defaults.v1.json` to `files` and appended the three test files to `test`. Nothing else changed; `private: true` kept and no dependencies added.
- `C:/Users/mmiha/Programming/kordrun/docs/workflow-config/project-config.v1.schema.json`: only the root `$comment` (line 3) and `title` (line 4) values changed, in place, with LF kept. Neither contains "not implemented". The validator-rule sentence now ends "defined in the contract and checked by the loader, not in this schema".

### Interface deviations and additions
- **Extra exports, nothing removed or renamed:**
  - `config-json.mjs` also exports `splitPointer`, `escapeControl`, `looksLikeCredential` and `displayKey`.
  - `config-schema.mjs` also exports `SCHEMA_ANNOTATION_KEYWORDS` (`$schema`, `$comment`, `title`, `default`), `checkSchemaKeywords`, `validateAgainstSchema`, `classifyPathDefect`, `classifyPathRule`, `schemaDescribes`, `deepEqual` and `typeName`.
- **`SUPPORTED_SCHEMA_KEYWORDS` holds exactly the 16 D-b keywords.** Annotations are in the separate constant. A keyword-walk test must allow SUPPORTED, CONTAINER and ANNOTATION together, or it will flag `title`/`$comment`/`default`.
- **Root pointer:** `parseJson` error pointers and the diagnostic `pointer` field use `/` for the root. Keys in the `positions` map use the RFC form `''` for the root.

### Decisions on points the plan left open
- **Order of checks:** argument checks (throw) come first, then root verification (git rev-parse, throws), then the platform check (sole diagnostic), then the project file.
- **Strict options:** unknown option keys at any level throw `ERR_KORDRUN_ARGUMENT`. So does a `task.path` that is not a repository-relative POSIX path; an L-04 test must use a valid relative path outside `tasks.root`, e.g. `other/<id>`.
- **Project file name:** the exact-case name is checked against the root directory listing, so a case variant counts as `file.missing`.
- **One diagnostic per override entry** (the first failing check). Check order: pointer kind (unknown or forbidden), then source, then fixed-field, then kind-specific source rule, then evidence, then value. The exception is invalid `extra_verification` elements: each bad element gets its own `schema.pattern` at `/task/extra_verification/<i>`.
- **Task diagnostic label:**
  - launch-argument entries use `task:launch-argument`;
  - user-instruction entries with a valid evidence path use `task:<evidence>`;
  - otherwise `task:user-instruction`, or `task:unknown-source` when the source itself is invalid.
- **Argument rules:** at most one Windows issue per element, in the order quote, then trailing backslash, then batch metacharacter.
- **Cross-field primary operand:**
  - For `cross.concurrency`, the higher-precedence layer is the primary operand. On a tie, `max_implementers` is primary.
  - Branch refusal checks rules in the order main, master, head, default-branch, protected-branch, remote-head-default, remote-prefix, refs-prefix. The first match wins.
  - A remote HEAD that cannot be resolved (any non-zero status) gives the warning `git.remote-head-unknown` at `/repository/remote`.
- **Cascade suppression:** `scratch.not-ignored` and `git.unverifiable` on `scratch_dir` do not suppress X-06. I found this in smoke testing: before the fix, an un-ignored scratch dir inside the tasks root hid `cross.scratch-in-root`.
- **Resolution metadata:**
  - Machine-local `sources` entries have `algorithm: null` and `sha256: null`.
  - `evidence_verification` is always `'presence-and-consistency'`.
  - `applied_overrides` lists machine entries first, then task entries.
  - With no task, `task_id` is null.
- **`$comment` with an object value inside `commands`** gives `schema.type` (expected string), not `schema.property-name`. The key passes `propertyNames`.
- **T-10 conflict with the X-07 golden string:** the must-contain table wants `cannot raise a cap…` / `reviewed change to shared defaults` for "use five agents". But the X-07 golden fixes the text for a 5-agent cap as `…fix lower the request, or change the shared defaults through review`. I kept the golden text for `task.cap-exceeded`. The T-10 wording is on `task.unknown-field` (fix: `request a reviewed change to shared defaults`).
- **Credential heuristic:** `github_pat_` followed by any `[A-Za-z0-9_]+`. Test samples need roughly realistic lengths for the `ghp_` (36 or more characters), AKIA (16) and Bearer (20 or more) shapes.

### Smoke checks run (scratch scripts under `C:/Users/mmiha/AppData/Local/Temp/claude/s/675494600276/scratchpad`)
- `node --check` on all three modules: OK.
- `node tools/workflow/validate.mjs`: "Workflow definitions and required files are valid."
- **`smoke1.mjs`** (real git, isolated config):
  - Both examples load `ok:true` on windows and linux with no diagnostics or warnings. The Dayflow repo root contains a space, `'`, `[ ]`, `$` and `é` (C-13 load part).
  - The git calls made were only `rev-parse`, `check-ref-format` and `check-ignore`.
  - No form of the temp root appears in the resolution; results are frozen.
  - The project hash is `b8296cc2…`, equal to the provenance hash of the Dayflow example.
  - `resolveCommandArgv` works; refusal when `extra_args` is false works.
- **`smoke2.mjs`** (fake git):
  - D-01 and X-07 produce exactly the golden messages, in order.
  - Also covered: parse errors (empty file, trailing comma, comment hint, NaN, duplicate key, root array, second BOM, invalid UTF-8), file missing, R-01 to R-05, a mixed schema fixture, the path classifier, path.rule, case-mismatch, `~/x` treated as a literal, S-08, S-07, X-05 with known ids, X-06, credential warnings, M-01 tiers and labels, machine errors in order, T valid and supersession, T errors, X-02/X-03, X-04 including HeAd/MAIN/Master/remote-head case/protected/prefixes, L-04, C-03, and F-18 escaping.
- **`smoke3.mjs`:**
  - Each §4.3 error code is thrown in its intended case.
  - Two runs give identical output.
  - Every output object is a plain, deep-frozen object.
  - A junction escape gives `path.outside-repository`.
  - A directory or a file over 1 MiB gives `file.invalid`.
  - `__proto__` and a credential-shaped key are handled and redacted.
  - D-q/C-14 and the C-07 elements give no errors or warnings.
  - C-11 refusal and element rules behave as specified.
  - The A-02 hash vectors hold, and a BOM+CRLF file hashes the same as the LF form with the BOM kept.
  - `defaultMachineLocal` equals `defaultDataDir` in 6 combinations (both platforms; LOCALAPPDATA/XDG set, unset or relative).
- **`pin.mjs`:** reproduced the AC-20(a) substitution-back. The rebuilt sha is `be90dbae…`, equal to provenance.
- `npm pack --dry-run --json --ignore-scripts --offline` includes the three modules, the defaults JSON and the schema, and no `docs/tasks/`.

### Known gaps and limits
- **File symlink case not exercised:** creating the symlink gave `EPERM` on this machine. The `lstat` not-a-link rule is untested here.
- **A dangling symlink inside a configured path counts as missing.** For `tasks.root` and `scratch_dir`, which need not exist, its target's containment is not checked.
- **Static-scan wording:** `config-loader.mjs` legitimately contains the strings `agent-audit` (a default data-dir path segment) and `collector_install_dir` / `DAYFLOW_COLLECTOR_HOME`. An AC-1 scan must check import specifiers, not raw substrings. There are no imports of audit-store, agent-audit, collector, start-task or plugin-runtime. `process.env` appears once, in the default-adapter construction; `child_process` is used only in `createGitAdapter`.
- **macOS:** host case-insensitivity for root comparison is inferred from `path.sep`. That is right for Windows and Linux; macOS was not considered.
- **Shell gotcha:** heredocs in this Bash environment collapse backslashes. I worked around it with the Write tool; worth knowing for anyone scripting edits here.
