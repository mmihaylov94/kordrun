# D009 docs updater (DRAFT) — patch section of the report, verbatim

Supplement to [009-docs-result.md](009-docs-result.md). The coordinator first saved the report with the patch
section abbreviated (a deviation from "save actual results without rewriting"); that file is already hashed in
the record, so the verbatim patch section is preserved here instead of editing it. See decisions.md C-07.

---

## Patch

### 1. README.md

Old:
```
**Status: user-level task/bug workflow bootstrap implemented.** The configuration contract is designed;
its loader, full consumer migration and collector installation/update packaging remain unimplemented.
The selected project configuration filename is `kordrun.config.json`; no tool consumes it yet.
```
New:
```
**Status: user-level task/bug workflow bootstrap and configuration loader implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). No consumer uses it yet: the launcher, bootstrap, audit recorder,
skills and CI-readiness logic do not read the file. Consumer migration, `config-resolution` audit records,
the machine-local file format, shell rendering and collector installation/update packaging remain unimplemented.
```

Old:
```
The bootstrap uses `origin`, its default branch and `docs/tasks/`; it refuses active configuration
until the loader is implemented. No global permission changes or npm publication are needed.
```
New:
```
The bootstrap uses `origin`, its default branch and `docs/tasks/`; it still refuses an active
`kordrun.config.json` because it does not call the loader yet. No global permission changes or npm
publication are needed.
```

Old:
```
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now.
```
New:
```
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now, plus the
  unconsumed configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`).
```

Old:
```
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: authoritative reusable configuration design.
```
New:
```
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: authoritative reusable configuration design.
- `docs/CONFIG_LOADER.md`: the implemented loader API, diagnostics, limits and what is not yet consumed.
```

### 2. AGENTS.md

Old:
```
Step 4 preserved the extracted implementation. The owner brought forward a minimal user-level
workflow bootstrap; see docs/USER_WORKFLOWS.md. Complete the configuration contract in step 5
and the remaining plugin/service acceptance in later steps. Do not describe
inactive templates, a proposed loader or untested platform support as operational.
```
New:
```
Step 4 preserved the extracted implementation. The owner brought forward a minimal user-level
workflow bootstrap; see docs/USER_WORKFLOWS.md. The step 5 configuration loader slice exists in
tools/workflow/config-*.mjs (docs/CONFIG_LOADER.md); consumer migration and the remaining
plugin/service acceptance belong to later work. Do not describe inactive templates, unmigrated
consumers or untested platform support as operational.
```

Old:
```
The bootstrap intentionally refuses active kordrun.config.json until the loader exists. Do not
activate the imported Dayflow templates or install/update collector services as a workflow side effect.
```
New:
```
The loader exists, but no launcher, bootstrap, recorder, skill or CI check consumes it, so the bootstrap
still refuses an active kordrun.config.json. Do not activate the imported Dayflow templates or
install/update collector services as a workflow side effect.
```

### 3. CLAUDE.md

Old:
```
conversation. The config loader is not implemented. Do not activate the old templates or replace
the working Dayflow collector. Follow the installed protocol and preserve project-local task audits.
```
New:
```
conversation. The config loader exists (docs/CONFIG_LOADER.md) but no workflow consumes it yet, so the
bootstrap still refuses an active kordrun.config.json. Do not activate the old templates or replace
the working Dayflow collector. Follow the installed protocol and preserve project-local task audits.
```

### 4. docs/USER_WORKFLOWS.md

Old:
```
- No config loader yet. New tasks refuse `kordrun.config.json` rather than silently ignoring policy.
```
New:
```
- The configuration loader exists in `tools/workflow/` ([CONFIG_LOADER.md](CONFIG_LOADER.md)) but the
  bootstrap does not call it, and it is not part of the installed plugin artifact. New tasks refuse
  `kordrun.config.json` rather than silently ignoring policy.
```

### 5. docs/WORKFLOW_PLATFORM_ROADMAP.md

Old (line 4, two fragments):
```
Step 3: contract designed; not implemented (no workflow tool reads it).
```
New:
```
Step 3: contract designed; the loader slice of step 5 is implemented, but no workflow tool consumes the configuration yet.
```

Old:
```
Next: the step 5 configuration loader and remaining generalization.
```
New:
```
Next: migrate consumers to the step 5 configuration loader and finish the remaining generalization.
```

Old:
```
   *Design recorded 2026-12-05; not implemented.* The [configuration contract](WORKFLOW_CONFIG_CONTRACT.md), its schema, inactive examples and validation cases are a design only. No launcher, recorder, validator, skill or CI check reads a project configuration file yet. Loader, validator, active project file and consumer migration belong to steps 4–5.
```
New:
```
   *Design recorded 2026-12-05.* The [configuration contract](WORKFLOW_CONFIG_CONTRACT.md), its schema, inactive examples and validation cases are the design. The step 5 loader slice now implements it ([CONFIG_LOADER.md](CONFIG_LOADER.md)), but no launcher, recorder, validator, skill or CI check reads a project configuration file yet, and no active project file exists. Consumer migration belongs to step 5.
```
(keep the existing "Task audit: ..." sentence after it unchanged.)

Insert after the step 5 paragraph (after the line ending "other providers can follow later."):
```

   *Progress (loader slice).* Delivered: strict JSON parsing, schema validation, merge of shared defaults, project file, explicit machine-local inputs and task overrides, cross-field rules, safe resolution metadata and a command-selection helper, with tests on Linux and Windows. Not delivered: launcher, task recorder, fingerprint root, validator profiles and test/CI skill migration; an active Dayflow `kordrun.config.json`; `config-resolution` audit records and raw launch-argument recording; the machine-local file format; shell rendering; the `dayflow-*` and `DAYFLOW_*` rename; Dayflow resolution-equality checks (validation cases E-01 to E-10).
```

Old:
```
- [Workflow project configuration contract](WORKFLOW_CONFIG_CONTRACT.md) (design only; not implemented)
```
New:
```
- [Workflow project configuration contract](WORKFLOW_CONFIG_CONTRACT.md) and [configuration loader](CONFIG_LOADER.md) (loader implemented; consumers not migrated)
```

### 6. docs/EXTRACTION.md (stale at line 14-16 only)

Old:
```
filename, but no file is activated or consumed yet. Imported guides are marked as Dayflow references;
```
New:
```
filename. A loader for it now exists ([CONFIG_LOADER.md](CONFIG_LOADER.md)), but no file is activated and no workflow tool consumes it yet. Imported guides are marked as Dayflow references;
```
Lines 30 and 36-38 are historical or still true; left unchanged.

### 7. docs/WORKFLOW_CONFIG_CONTRACT.md (normative rules unchanged)

Old (line 5, first sentences):
```
**Status: Design only; not implemented.** No workflow tool reads a project configuration file. The imported tools retain legacy defaults; the user-level bootstrap uses explicit consuming-project roots with fixed defaults. Neither implements this configuration contract.
```
New:
```
**Status: Design complete; loader slice implemented, consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)), but no workflow tool consumes a project configuration file. The imported tools retain legacy defaults; the user-level bootstrap uses explicit consuming-project roots with fixed defaults and still refuses an active `kordrun.config.json`.
```
(the rest of line 5 stays; change its last clause "define the acceptance tests for the step 5 implementation" to "define the acceptance tests for the step 5 implementation; section 18 there maps them to committed tests".)

Old (line 9 table row):
```
| This contract, the JSON Schema, two inactive examples, documented validation cases | Loader and validator, active project file, consumer migration, `config-resolution` audit evidence, machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |
```
New:
```
| This contract, the JSON Schema, two inactive examples, documented validation cases | Loader and validator (implemented later in step 5 as an unconsumed API); still undelivered: active project file, consumer migration, `config-resolution` audit evidence, machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |
```

Old (line 19, last sentence):
```
The examples remain inactive; no consumer reads this file until step 5.
```
New:
```
The examples remain inactive; the loader can read this file, but no consumer does yet.
```

Old (line 205):
```
project file path label `kordrun.config.json` (selected name; loader not implemented).
```
New:
```
project file path label `kordrun.config.json` (selected name; the loader exists but is not consumed).
```

Old (section 13 intro, line 257):
```
Step 4 extraction is underway. The implementation and migration items in step 5 remain undelivered.
```
New:
```
Step 4 extraction is complete. Step 5 item 1 (the loader and validator) is delivered as an unconsumed API; the remaining items in step 5 are undelivered.
```

Old (line 261):
```
  1. A strict loader and validator built from the [validation cases](workflow-config/VALIDATION_CASES.md), tested on Linux and Windows CI.
```
New:
```
  1. A strict loader and validator built from the [validation cases](workflow-config/VALIDATION_CASES.md), tested on Linux and Windows CI. *Delivered* in `tools/workflow/config-loader.mjs` ([CONFIG_LOADER.md](CONFIG_LOADER.md)); Linux and Windows CI results belong to the pull request, not this text.
```
Items 2 to 6 stay marked as undelivered by the intro; add the progress note below directly after the list:
```
Progress note: only item 1 is delivered. No consumer (launcher, recorder, fingerprint, validator, skills) uses the loader. Item 4 (`config-resolution` records and raw launch-argument recording) and item 5 (the rename) are not started. The loader returns the safe resolution metadata that item 4 will record but writes no record.
```

Append new section at the end of the file (after section 14):
```

## 15. Implementation decisions

Choices made while implementing the loader slice where the contract was silent or its example was inconsistent. They do not change the normative rules above. Details: [CONFIG_LOADER.md](CONFIG_LOADER.md).

- **Platform check first.** An unsupported platform returns the single `platform.unsupported` diagnostic after the root is verified and before the project file is read (section 7 versus the section 8 short-circuits).
- **Rules in both section 3 and section 6.** Command-reference and scratch-in-root checks are reported in the section 6 cross-field phase, in the section 6 order.
- **Root pointer.** A diagnostic about the document root uses `/`. Pointer control characters are escaped as `\uXXXX` in `message` only; the `pointer` field keeps the raw RFC 6901 form with credential-shaped segments replaced by `<redacted>`.
- **Credential-shaped project strings** are warnings (`credential.suspected`), never errors, as section 9 says.
- **Branch refusal.** Comparison is case-insensitive only for `HEAD`, `main`, `master`, `repository.default_branch` and the remote HEAD default; the `refs/` prefix, the `<remote>/` prefix and `protected_branches` compare exactly. An unresolved remote HEAD is a warning (`git.remote-head-unknown`), not an error.
- **Task record.** With a task, `workflow`, `branch`, `branch_mode` and `base_ref` always come from the task's `task.json`. Launch-argument entries only mark values as launch arguments and must equal the record. `--base` with a reused branch is `cross.base-reuse` independent of that comparison. Without a task, task fields are null and the task cross-field rules are skipped.
- **Task overrides.** `/task/extra_verification` accepts either source; a later entry wins only if it is still a valid narrowing, and the superseded entry is kept in `superseded_overrides`. A task `max_turns` is capped only by the resolved lower-layer value; there is no shared `max_turns` limit.
- **Machine-local.** Resolution is flag, then environment variable, then file entries, then the caller-supplied default. `null`, non-string values, duplicate file pointers and malformed entries are errors, never last-wins. Values from the default tier appear only in `resolution.sources`, not in `applied_overrides`. `/machine/claude_executable` has no flag, variable or built-in default; it resolves only from a file entry or a caller default (contract section 5 names none).
- **Windows argument rules** always apply to a `platforms.windows` variant, whatever platform is loaded, and to a base form only when loading for `windows`.
- **Source labels.** In `resolution.sources`, task files carry the bare repository path (section 10 "path label"); diagnostics use the `task:<path>` form.
- **Example (i) normalised.** Example (i) in section 11 prints `task:<prompt path>:/concurrency/max_active_agents = 3 exceeds ...`, which does not follow the section 8 form `<source>:<json-pointer>: <problem>`. The loader emits `<task label>:/concurrency/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value`. Section 8 is normative; the example is illustrative.
- **D-05 fix text.** Validation case D-05 suggests "create it or set its name". The loader has no project-file name option, so the fix is `create kordrun.config.json at the repository root`.
- **P-10 case mismatch.** A path that differs only by case from an existing entry is `path.case-mismatch` ("differs only by case"), distinct from `path.outside-repository` ("resolves outside the repository") for links and junctions. Both are errors. Case mismatch is detected by directory listing, so behaviour is the same on case-sensitive and case-insensitive filesystems.
- **Schema validator.** A hand-written subset validator supports `type`, `properties`, `additionalProperties`, `required`, `enum`, `const`, `pattern`, `minLength`, `minItems`, `uniqueItems`, `items`, `minimum`, `maximum`, `anyOf`, local `$ref` and `propertyNames`, with `$defs` as a container and `$schema`, `$comment`, `title`, `default` as ignored annotations. Any other keyword makes the loader throw `ERR_KORDRUN_DEFAULTS_INVALID` (fail closed).
- **Schema annotations.** Only the schema's root `title` and root `$comment` changed, to stop saying "not implemented"; a test restores the original strings and compares the result with the provenance hash. The examples are byte-identical.
```

### 8. docs/workflow-config/VALIDATION_CASES.md

Old (line 1):
```
> Historical design-validation results refer to the Dayflow source revision. Current extraction checks are recorded in [the extraction task](../tasks/2026-12-05-kordrun-extraction/verification.md). No loader is implemented.
```
New:
```
> Historical design-validation results refer to the Dayflow source revision. Current extraction checks are recorded in [the extraction task](../tasks/2026-12-05-kordrun-extraction/verification.md). The loader slice is implemented; section 18 maps these cases to committed tests and named deferrals. The status column of the existing rows is historical and is not rewritten.
```

Old (line 5, first sentence):
```
Status: design validation only. The [contract](../WORKFLOW_CONFIG_CONTRACT.md), schema and examples are designed, not implemented; no loader exists.
```
New:
```
Status: design validation, plus the loader coverage mapping in section 18. The [contract](../WORKFLOW_CONFIG_CONTRACT.md), schema and examples are designed; the loader is implemented ([CONFIG_LOADER.md](../CONFIG_LOADER.md)) but consumers are not migrated. Rows in sections 2-17 keep their original status text.
```

Append after the last existing section:
```

## 18. Coverage by the committed loader tests

Tests: `tests/config-loader.test.mjs` (loader), `tests/config-json.test.mjs` (parser), `tests/config-contract.test.mjs` (drift, static and pin guards). Table-driven cases use a recording fake git; integration cases use isolated real git repositories. Test titles carry the case IDs or the plan AC numbers below. This section records coverage only; it does not rewrite rows above, and it does not claim a CI result.

| Cases | Covered by |
| --- | --- |
| V-01 to V-06, V-08 to V-11, O-03 | loader tests V-01/V-07, V-02/V-09, V-03/V-11, V-04, V-05/V-06, V-10, O-03, plus the shipped-defaults drift tests in `config-loader.test.mjs` |
| V-07 (loader values) | `V-01 / V-07` loads and resolves the Dayflow example; equality with Dayflow's launcher constants stays deferred to consumer migration |
| S-01 to S-06, S-09 | table-driven rows S-01a onward; S-07, S-08, S-10, S-11 named tests |
| R-01 to R-05 | `R-01`, `R-05` and the version rows; D-05 sole-diagnostic tests |
| P-01 to P-06 | table rows P-01a onward; P-07, P-08, P-09, P-10, P-12 named tests (P-10 file symlink case skips without link privileges; junction escape and case-mismatch run) |
| C-01, C-01a, C-02, C-03, C-08, C-09, C-10, C-11, C-12, C-14, C-17 | named loader tests; C-07 and C-07b: the load part only |
| C-16, G-03 (load part) | `C-16` no execution; `G-03` no repository mutation |
| M-01 to M-04, O-01, O-02, O-04, P-11 | machine-local tests, including null and non-string values, duplicate entries and canary non-leak |
| T-01 to T-11, L-01, L-02, L-04 (API part) | task-layer tests, including the golden messages |
| X-01 to X-07, D-01 | cross-field tests; `D-01 golden` and `X-07 golden` compare exact messages |
| K-01 to K-04, G-01, G-02 | table rows and credential tests |
| A-01 to A-06 (in-memory) | resolution tests; `sourceHash` vectors |
| D-02 to D-07 | parser and loader tests (`config-json.test.mjs`, loader D-0x tests) |
| H-04 | `config-contract.test.mjs`: schema field set equals the contract catalogue, in both directions, with a mutation self-check |
| H-03 | the schema keyword allowlist test; the loader fails closed on an unsupported keyword |
| H-01, H-02, H-06, V-01, V-02 (re-covered) | parse and load of both examples; byte-identity of both examples against provenance |
| H-05 | **Superseded.** "Nothing under `tools/` references the schema" no longer holds: the loader intentionally reads `docs/workflow-config/project-config.v1.schema.json`. A committed test asserts that no active `kordrun.config.json` exists in this repository. |
| H-07 to H-09, H-10 to H-13 | design-hygiene checks already executed; not repeated, except as noted above |

Deviations from the oracle text:

- **D-05** fix text is `create kordrun.config.json at the repository root`, because the loader has no project-file name option.
- **P-10** uses two codes: `path.outside-repository` for links and junctions, and `path.case-mismatch` ("differs only by case") for case-only mismatches. The oracle's single wording "resolves outside the repository" does not fit a case-only mismatch.
- **D-01 and T-04** follow the section 8 format; contract example (i) is normalised the same way.

Named deferrals (not covered, not delivered):

| Cases | Deferred to |
| --- | --- |
| C-05, C-06, C-07 and C-07b (real shell), C-13 (shell part), C-15, G-03 (rendering) | shell rendering and real-shell probes (AT-07, AT-08); the loader renders nothing |
| C-12 serialization, V-07 equality, T-07 `requested_*`, A-04 `requested_*` and `observed_*`, A-07 per-migration | consumer migration |
| T-08 task-end text, L-03 | launcher migration |
| L-04 record and resume part, L-05, L-06, A-01/A-03/A-05/A-06 record writing | resume and `config-resolution` audit records (not written by the loader) |
| M-01..M-04 "old names read after rename" | the `DAYFLOW_*` rename (not done) |
| Q-01 to Q-11 | CI readiness evaluator (AT-10) |
| E-01 to E-10 | Dayflow migration; needs the Dayflow repository |
```

### 9. docs/CONFIG_LOADER.md (new file, full content)

The full proposed file content is identical to what the APPLY step is instructed to create; to avoid a
third copy, the authoritative verbatim text is the committed `docs/CONFIG_LOADER.md` as applied by D010/APPLY
(differences from this draft, if any, are listed in that result). Section headings in the draft:
Configuration loader (status, files, no execution); API (Inputs, Outputs, Thrown errors, Git); Diagnostics
(Order and short-circuits, Codes, Redaction); Evidence verification limits; Machine-local input model;
Known limitations; Not delivered; coverage link to validation cases section 18.

End of patch. Verify before applying: the README/AGENTS/CLAUDE old strings, the contract line 5 clause edit, and the roadmap line 4 fragments are exact substrings of the current files (I copied them from the reads above).
