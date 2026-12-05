Proposed patch for the config-aware startup docs task. I made no edits. Each block is an exact `old_string` to `new_string` replacement, and an old block that spans several lines is contiguous in the file. Every statement in the new text is backed by the code in `tools/workflow/{plugin-runtime,project-context}.mjs`, by `tests/config-runtime.test.mjs` (RT-xx test titles), and by the I1 and I2 reports.

Notes before the patch:
- Every `plugin/**` edit below (WORKFLOW.md, FOLLOW_UP.md, AUDIT.md, three SKILL.md files, README.md) changes the plugin artifact digest. That is expected for this task. These edits are prose only, so the frozen content manifest comparison and the review gate decide whether the existing checks still apply.
- I found no test that pins text in these docs, apart from the schema title pin (AC-20). I did not touch the schema.
- Hosted CI results are left out on purpose. Local runs were Windows only (I1 and T1 reports). I did not add that as a doc claim.

---

## 1. `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`

**Edit 1.1 (status, lines 3-6)**

OLD:
```
This bootstrap uses origin, its advertised default branch, docs/tasks/, feat/ and bug/ prefixes.
It does not read kordrun.config.json. If that file exists, new tasks fail with a clear message;
complete configuration consumer integration before using configurable paths or policy. Existing bootstrap tasks
can resume with their recorded settings. Project guidance determines checks and manual acceptance.
```
NEW:
```
Without a kordrun.config.json this bootstrap uses origin, its advertised default branch, docs/tasks/,
feat/ and bug/ prefixes, and reports "configuration not recorded". A committed, valid
kordrun.config.json at the repository root is resolved by the runtime for prepare, start, resume, bind,
record, report and fingerprint. It enforces the remote, default and protected branches, new-task base,
branch prefixes, tasks.root and tasks.scratch_dir, and each task records immutable config-resolution
evidence. An invalid, untracked or modified file stops the command with its diagnostics; there is never a
fallback to bootstrap defaults. Other settings are guidance only (see Configuration summary). Existing
bootstrap tasks resume with their recorded settings. Project guidance determines checks and manual acceptance.
```

**Edit 1.2 (task path entry, line 23)**

OLD:
```
A leading docs/tasks/<task-id> selects an existing task. Any remaining text, including subsequent
```
NEW:
```
A leading <task-dir> (docs/tasks/<task-id>, or <tasks.root>/<task-id> in a configured repository)
selects an existing task. Any remaining text, including subsequent
```

**Edit 1.3 (scratch, start, line 42-48)**

OLD:
```
Use runtime prepare to ensure the two scratch paths are locally Git-ignored. This only appends
owned entries to Git's local exclude file; it does not change committed project configuration.
Save the exact prompt in .kordrun/prompt.md. Invoke runtime start <slug> --prompt-file <file>
--workflow feature|bug, forwarding explicit --branch/--base safely as separate arguments.
No --branch means a new branch. Existing named branches are reused with fetch/fast-forward only.
No stash, reset, forced switch, default-branch work or inferred branch reuse. Concurrent work uses
a separate worktree. A conflicting occupied branch is a blocker.
```
NEW:
```
Use runtime prepare. It prints {configured, scratch_dir, store_dir}; save the exact prompt and any
recorder input under the reported scratch_dir. A configured scratch_dir must already be Git-ignored
(the loader checks it), so prepare creates it and writes no exclude. Without configuration the fallback
is .kordrun/, which prepare adds, with the .dayflow/ binding store, to Git's local exclude file. It
never changes committed project configuration.
Invoke runtime start <slug> --prompt-file <file>
--workflow feature|bug, forwarding explicit --branch/--base safely as separate arguments.
No --branch means a new branch. Existing named branches are reused with fetch/fast-forward only.
No stash, reset, forced switch, default-branch work or inferred branch reuse. Concurrent work uses
a separate worktree. A conflicting occupied branch is a blocker.

In a configured repository start takes the remote, default and protected branches, new-task base and
prefixes from the configuration. It refuses a base/branch that adds or removes kordrun.config.json or
changes an enforced setting. The target configuration is first validated in a temporary detached
worktree outside the repository (a full checkout that runs the repository's post-checkout hook and
filters), which is always removed and whose path is never printed. A failure after the switch writes
no task files, rewinds nothing and prints the exact state and manual commands. task.json is written
last, so a directory without it, or a configured one without a config-resolution record, is
incomplete and never treated as initialized.
```

**Edit 1.4 (resume and bind, lines 50-52)**

OLD:
```
For an existing task use runtime resume <task-dir> --workflow feature|bug. It verifies the recorded
branch, workflow, runtime and audit integrity. Resume the next unfinished phase, not a new task.
```
NEW:
```
For an existing task use runtime resume <task-dir> --workflow feature|bug. It verifies the recorded
branch, workflow, runtime and audit integrity; --base and --branch are rejected. Resume the next
unfinished phase, not a new task.

Resume re-resolves configuration every time, including on follow-up entry. Unchanged: nothing is
appended. A committed change to the project file or the shared-defaults label appends a
config-resolution record naming the changed sources. It stops on invalid or missing configuration, an
uncommitted edit of kordrun.config.json, a changed project.id, a fixed branch/base/workflow conflict
("start a new task"), an edited task.json ("task.json is immutable; restore it from git") and a task
outside tasks.root. A configured task never resumes unconfigured. A historical task in a repository
that later adds configuration adopts it at that resume; the earlier period stays "configuration not
recorded", with no backfill. bind and record stop with "configuration changed since the last
resolution; run runtime resume <task> first" until resume has appended.
```

**Edit 1.5 (new subsection, insert after the bind paragraph, i.e. before `## Audit and scheduling`)**

OLD:
```
installed or started. Missing telemetry remains unavailable. Runtime report exports observed data.

## Audit and scheduling
```
NEW:
```
installed or started. Missing telemetry remains unavailable. Runtime report exports observed data.

### Configuration summary

start and resume print a `configuration` member built from the resolved effective settings, never the
raw file and with no absolute path. Read it before delegating.

- `enforced`: remote, default_branch, protected_branches, new_task_base, branch_prefixes, tasks_root,
  scratch_dir. The runtime applies these.
- `guidance`: commands (IDs, argv, cwd; never executed), verification rules, required CI checks,
  manual acceptance, docs, concurrency, delivery mode. Follow them on top of project instructions; they
  never relax a shared gate, and the runtime neither enforces nor executes them.
- `profiles`: each configured model, effort or max_turns that differs from the installed agent
  definition, marked "not applied; installed value used". Dispatch with the installed profile. Record
  requested_* only for values the dispatch actually sent, and never claim a listed value was applied.
  For a configured task the hook records configured_* from the latest verified config-resolution record,
  or null when it cannot be read; observed_* is unchanged.
- `unmigrated`: what the configuration does not yet control (see docs/CONFIG_LOADER.md, Not delivered).
- `notes`: for example a platform that differs from the latest record (reported, not recorded) and
  "launch arguments not recorded; --base/reuse consistency not verifiable" for adopted tasks.

## Audit and scheduling
```

**Edit 1.6 (recorder, line 59)**

OLD:
```
Read AUDIT.md for record schemas. The coordinator is the sole audit writer. Use runtime record (with --adopt-legacy on the first record to preserve the launcher status) for
```
NEW:
```
Read AUDIT.md for record schemas. The coordinator is the sole audit writer. Use runtime record (with --adopt-legacy on the first record to preserve the handwritten launcher status of an unconfigured bootstrap task; configured tasks start with generated views) for
```

---

## 2. `c:\Users\mmiha\Programming\kordrun\plugin\docs\FOLLOW_UP.md`

**Edit 2.1 (line 8)**

OLD:
```
Accept `/kordrun:follow-up docs/tasks/<task-id>` and the entire request in one message. In the same
```
NEW:
```
Accept `/kordrun:follow-up <task-dir>` (`docs/tasks/<task-id>`, or `<tasks.root>/<task-id>` when
configured) and the entire request in one message. In the same
```

**Edit 2.2 (line 14)**

OLD:
```
1. Run runtime `resume <task-dir>`; read task identity, latest checkpoint, worker ledger and relevant
```
NEW:
```
1. Run runtime `resume <task-dir>`; it re-resolves configuration, so a committed configuration change
   appends a config-resolution record first and invalid configuration stops the round (WORKFLOW.md).
   Read task identity, latest checkpoint, worker ledger and relevant
```

---

## 3. `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md`

**Edit 3.1 (lines 10-12)**

OLD:
```
Save a UTF-8 JSON input under ignored .dayflow/ and invoke:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record docs/tasks/<task-id> --input .dayflow/record.json
```
NEW:
```
Save a UTF-8 JSON input under the ignored scratch directory reported by runtime prepare and invoke
(<task-dir> is docs/tasks/<task-id>, or <tasks.root>/<task-id> in a configured repository):

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record <task-dir> --input <scratch_dir>/record.json
```

**Edit 3.2 (new subsection, insert before `## Generated views and recovery`)**

OLD:
```
local-complete and its actual verification evidence.

## Generated views and recovery
```
NEW:
```
local-complete and its actual verification evidence.

### Configuration resolution (written only by the runtime)

Runtime start, and resume when configuration changed or is adopted, append this event. It is never
coordinator input: `record --input` rejects it with "Configuration evidence is written only by the
runtime."

    {
      "type": "config-resolution", "phase": "start", "project_id": "<id>", "task_id": "<id>",
      "changed_sources": ["kordrun.config.json", "shared"], "note": null,
      "resolution_path": "config/001-resolution.json"
    }

phase is start or resume. changed_sources is empty at start and adoption, and otherwise names only the
project file and the shared-defaults label. resolution_path is `config/NNN-resolution.json`, with NNN
the record's ordinal among config-resolution records. The evidence file holds the loader's safe
resolution plus warnings; it never holds the raw configuration, an absolute path or a machine-local
value, and credential-shaped strings are `<redacted>`. It is hashed like other evidence. Reading a task
verifies each file's hash and identity. The event changes no worker, follow-up or delivery state and
is valid during an active dispatch or after delivery. The generated status gains a `Configuration:`
line only when such records exist.

A failed resolution writes no record; its diagnostics are printed only. New runtime tasks also carry
`launch_arguments` ({slug, workflow, branch, base}; raw values or null) and, when configured,
`configuration` ({mode, file, project_id}) in task.json, which is written last and is immutable. Tasks
without these records are reported as "configuration not recorded"; nothing is backfilled.

## Generated views and recovery
```

**Edit 3.3 (line 118)**

OLD:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record docs/tasks/<task-id> --render
```
NEW:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" record <task-dir> --render
```

**Edit 3.4 (lines 120-121)**

OLD:
```
On first use with handwritten views—including a new task's launcher-created status—explicitly pass
--adopt-legacy. Existing material is
```
NEW:
```
On first use with handwritten views—including an unconfigured bootstrap task's launcher-created
status—explicitly pass --adopt-legacy. Configured tasks start with generated views, and a historical
task adopting configuration at resume is backed up automatically. Existing material is
```

**Edit 3.5 (lines 141, 146)**

OLD:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --compare docs/tasks/<task-id>/evidence/001-content.json
```
NEW:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" fingerprint --compare <task-dir>/evidence/001-content.json
```

OLD:
```
executable modes, excluding task audit records. Keep executable fixtures out of that exclusion.
```
NEW:
```
executable modes, excluding task audit records (docs/tasks/, or exactly tasks.root in a configured
repository). Manifests made with different exclusions are not comparable. Keep executable fixtures
out of that exclusion.
```

**Edit 3.6 (lines 202-203)**

OLD:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report docs/tasks/<task-id>
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report docs/tasks/<task-id> --follow-up F001
```
NEW:
```
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report <task-dir>
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" report <task-dir> --follow-up F001
```

---

## 4. Skills

**`c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md` and `...\bug\SKILL.md`**

Edit 4.1 (line 5, same in both):

OLD:
```
argument-hint: "[--branch <name>] [--base <ref>] <request> | docs/tasks/<task-id> [follow-up request]"
```
NEW:
```
argument-hint: "[--branch <name>] [--base <ref>] <request> | <task-dir> [follow-up request]"
```

Edit 4.2 (lines 23-25, same in both):

OLD:
```
request text as shell code. Use prepare then start with a UTF-8 prompt file, or resume an existing
record, then bind this actual session before delegation. Do not skip binding silently.
```
NEW:
```
request text as shell code. Use prepare, save the prompt as a UTF-8 file under the scratch directory it
reports, then start with that file, or resume an existing record, then bind this actual session before
delegation. Do not skip binding silently. Read the configuration summary that start and resume print:
follow its guidance, treat listed profile values as not applied (dispatch with the installed profile and
record requested_* only for what a dispatch actually sends), and report what remains unmigrated.
```

**`c:\Users\mmiha\Programming\kordrun\plugin\skills\follow-up\SKILL.md`**

Edit 4.3 (line 5):

OLD:
```
argument-hint: "[docs/tasks/<task-id>] <follow-up request>"
```
NEW:
```
argument-hint: "[<task-dir>] <follow-up request>"
```

Edit 4.4 (line 19):

OLD:
```
Use runtime resume and bind, then the numbered follow-up recorder transitions before delegation.
```
NEW:
```
Use runtime resume and bind, then the numbered follow-up recorder transitions before delegation.
Resume re-resolves configuration; read its configuration summary, keep scratch files in the scratch
directory reported by prepare, and treat profile values listed as not applied as such (record
requested_* only for what a dispatch sends).
```

---

## 5. `c:\Users\mmiha\Programming\kordrun\plugin\README.md`

OLD (lines 6-7):
```
This bootstrap plugin follows project instructions, uses origin's default branch, docs/tasks/
and feat/ or bug/ branches. Configuration integration into this bootstrap is not implemented. See docs/WORKFLOW.md.
```
NEW:
```
This plugin follows project instructions. Without kordrun.config.json it uses origin's default branch,
docs/tasks/ and feat/ or bug/ branches. With a committed, valid one, task startup and resume enforce
its remote, branches, task root and scratch directory and record config-resolution evidence; its other
settings are guidance only. See docs/WORKFLOW.md.
```

OLD (line 10):
```
Use /kordrun:follow-up docs/tasks/<task-id> plus the full prompt in the original conversation for
```
NEW:
```
Use /kordrun:follow-up <task-dir> plus the full prompt in the original conversation for
```

---

## 6. `c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md`

**Edit 6.1 (status, line 3)**

OLD:
```
Status: **loader API implemented; consumers not migrated.** `tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` according to the [contract](WORKFLOW_CONFIG_CONTRACT.md) (schema version 1). No launcher, bootstrap, task recorder, skill or CI-readiness logic calls it. The bootstrap still refuses an active `kordrun.config.json`. The loader is not part of the installed plugin artifact.
```
NEW:
```
Status: **loader API implemented; consumed by plugin task startup and resume only.** `tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` according to the [contract](WORKFLOW_CONFIG_CONTRACT.md) (schema version 1). Its only runtime caller is `tools/workflow/project-context.mjs`, which the plugin runtime uses; the loader, `config-json.mjs`, `config-schema.mjs`, the defaults, the schema and a generated `package.json` are in the installed plugin artifact. No validator, test or CI skill, or CI-readiness logic calls it, and this repository has no active `kordrun.config.json`.
```

**Edit 6.2 (new section, insert before `## Known limitations`)**

OLD:
```
## Known limitations

- **Stale plugin text.** The shipped plugin still says the loader does not exist: `tools/workflow/plugin-runtime.mjs:2` and `:72`, and `plugin/docs/WORKFLOW.md:4-5`. They were left unchanged on purpose, because editing them changes the plugin artifact digest. The refusal itself remains correct.
```
NEW:
```
## Consumed by the plugin runtime

The runtime passes the consuming repository's root (never the plugin directory) and `platformFromNode(process.platform)`. It passes no machine-local input, so `effective.machine` is null.

- `prepare`, `start`, `resume`, `bind`, `record`, `report` and `fingerprint` load a committed, valid file. An absent file means the bootstrap policy. An invalid, untracked or modified file stops the command with the diagnostics and `warning:` lines, and there is no fallback.
- `start` uses `repository.remote`, `default_branch`, `protected_branches`, `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` and `tasks.scratch_dir`. It validates the target base/branch configuration in a temporary detached worktree before switching. It also refuses a target whose enforced settings or `project.id` differ from the checkout (a runtime check added beyond the loader's rules).
- Each configured task keeps `launch_arguments` and `configuration` in `task.json` and immutable `config-resolution` records (evidence: `resolution` plus `warnings`; `applied_overrides` holds launch-argument entries only). Details: [audit protocol](../plugin/docs/AUDIT.md).
- `resume` re-resolves on every call and appends only for a changed project file or shared label. A historical task adopts configuration at its first resume in a configured repository.
- `start` and `resume` print a summary of enforced settings, guidance, profile values that are not applied and the unmigrated list ([protocol](../plugin/docs/WORKFLOW.md)).
- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record.
- Coverage: `tests/config-runtime.test.mjs` (RT-01 to RT-25) and [validation cases section 18](workflow-config/VALIDATION_CASES.md).

## Known limitations

- **Schema title.** The schema title still says "consumers not migrated". A test pins it, so this document and the contract carry the status.
```

**Edit 6.3 (Not delivered, lines 123-132)**

OLD:
```
- Any consumer: launcher, bootstrap, recorder, fingerprint root, validator profiles, test and CI skills. The bootstrap refuses an active `kordrun.config.json`.
- `config-resolution` audit records, re-resolution on resume, and recording raw launch arguments in `task.json`.
- Machine-local file location and format; collector and Claude-executable defaults.
```
NEW:
```
- Other consumers: the legacy `start-task.mjs` CLI, validator profiles (`validate.mjs`), the test and CI skills, and execution of configured commands.
- Applying configured model, effort or `max_turns` to dispatches. Differing values are listed as "not applied; installed value used".
- Recording user-instruction overrides (delivery mode, profiles, caps, `extra_verification`). Only launch-argument overrides are recorded. A resolution failure prints its diagnostics and is not recorded.
- Machine-local inputs: none are passed (A-03 is a named deferral), and the file location and format and the collector and Claude-executable defaults are undefined.
- The `.dayflow/agent-audit` binding/event store, and the `report --all` and `--saved` output under `.dayflow/`.
```
(The remaining bullets, from "Shell rendering of commands" through "Hosted Linux and Windows CI results", stay as they are.)

---

## 7. `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md`

**Edit 7.1 (status, line 5; replace this substring only)**

OLD:
```
**Status: Design complete; loader slice implemented, consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)), but no workflow tool consumes a project configuration file. The imported tools retain legacy defaults; the user-level bootstrap uses explicit consuming-project roots with fixed defaults and still refuses an active `kordrun.config.json`.
```
NEW:
```
**Status: Design complete; loader slice implemented; task startup and resume consume it, other consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)). The plugin runtime resolves a committed project file for task startup and resume and records `config-resolution` evidence; the validator profiles, the legacy start-task CLI and the test and CI skills do not read it. The imported tools retain legacy defaults, and repositories without the file use the bootstrap defaults.
```

**Edit 7.2 (table cell, line 9)**

OLD:
```
| This contract, the JSON Schema, two inactive examples, documented validation cases | Loader and validator (implemented later in step 5 as an unconsumed API); still undelivered: active project file, consumer migration, `config-resolution` audit evidence, machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |
```
NEW:
```
| This contract, the JSON Schema, two inactive examples, documented validation cases | Loader and validator (implemented later in step 5), consumed by task startup and resume with `config-resolution` evidence; still undelivered: active project file, remaining consumer migration, machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |
```

**Edit 7.3 (section 1, line 19)**

OLD:
```
- The selected active project filename is `kordrun.config.json` at the repository root. The examples remain inactive; the loader can read this file, but no consumer does yet.
```
NEW:
```
- The selected active project filename is `kordrun.config.json` at the repository root. The examples remain inactive. The plugin runtime reads a committed file at this path for task startup and resume; no other consumer does, and this repository has no active file.
```

**Edit 7.4 (section 10 heading, line 183)**

OLD:
```
## 10. Audit provenance (designed for step 5)
```
NEW:
```
## 10. Audit provenance (delivered for task startup and resume)
```
(Followed by a one-line insertion at the end of the Lifecycle paragraph is not needed; section 15 records the choices.)

**Edit 7.5 (section 13, lines 257 and 268)**

OLD:
```
Step 4 extraction is complete. Step 5 item 1 (the loader and validator) is delivered as an unconsumed API; the remaining items in step 5 are undelivered.
```
NEW:
```
Step 4 extraction is complete. Step 5 item 1 (the loader and validator) is delivered. The startup and resume slice of items 2 and 4 is delivered; the rest of step 5 is undelivered.
```

OLD:
```
Progress note: only item 1 is delivered. No consumer (launcher, recorder, fingerprint, validator, skills) uses the loader. Item 4 (`config-resolution` records and raw launch-argument recording) and item 5 (the rename) are not started. The loader returns the safe resolution metadata that item 4 will record but writes no record.
```
NEW:
```
Progress note: item 1 is delivered. In item 2, the plugin launcher (`start`, `resume`), the task recorder, session binding, reporting and the fingerprint root now use the loader, with custom `tasks.root` support. Item 4 is delivered for new and resumed runtime tasks: `config-resolution` records and raw launch arguments in `task.json`. `workflow.test.mjs` passes unchanged, but equality of the resolved Dayflow configuration with today's constants (V-07) is deferred. Not migrated: the legacy start-task CLI, validator profiles, the test and CI skills, shell rendering, CI readiness, recording of user-instruction overrides, and machine-local inputs (A-03 deferred). Item 3 (no file is active in Dayflow or this repository) and item 5 (the rename) are not started.
```

**Edit 7.6 (section 15, append after the last bullet, "Schema annotations.")**

OLD:
```
- **Schema annotations.** Only the schema's root `title` and root `$comment` changed, to stop saying "not implemented"; a test restores the original strings and compares the result with the provenance hash. The examples are byte-identical.
```
NEW:
```
- **Schema annotations.** Only the schema's root `title` and root `$comment` changed, to stop saying "not implemented"; a test restores the original strings and compares the result with the provenance hash. The examples are byte-identical.

Choices made when the plugin runtime consumed the loader (task `2026-12-05-config-aware-startup`):

- **Target validation.** The configuration at the selected base/branch is validated in a temporary detached worktree outside the repository, which is always removed (`git worktree prune` as fallback) and never printed. The loader is unmodified. A base that adds or removes the file, or changes an enforced setting, is refused before the switch. After a switch, a failure writes no task files, rewinds no ref and prints the exact state and manual commands. The user chose this over switch-and-restore and over refusing differences (clarification C1).
- **`task.json` is immutable.** After the start record, any change to `task.json`, or to the effective task fields (`workflow`, `branch`, `base`, `branch_mode`), stops resume with "task.json is immutable; restore it from git". `task.json` is written last, so it is the commit point. Only a change to the project file or the shared-defaults label appends a record.
- **Committed configuration only.** Start, resume, bind and record require `kordrun.config.json` tracked and unmodified. `bind` and `record` also stop when the configuration changed since the latest record, until `resume` appends.
- **A-05 interpretation.** A failed resolution writes no record, and its diagnostics are printed, not recorded. Warnings are recorded in the evidence (A-06). A platform that differs from the latest record is reported in the summary and not recorded.
- **Historical tasks (C2).** A task started without configuration adopts it at its first resume in a configured repository. The first record is appended with a backup of the handwritten views under `records/legacy/`, and the earlier period stays "configuration not recorded". A historical task under a different root stops with the L-04 text.
- **Overrides.** `applied_overrides` holds launch-argument entries with `<taskPath>/task.json` as evidence. User-instruction overrides are not recorded.
- **Model provenance.** `configured_*` for a configured task comes from the latest verified record's `configured_profiles`, or null. `requested_*` is set only for values a dispatch actually sent. Configured model, effort and `max_turns` that differ from the installed agent definition are listed as "not applied; installed value used".
- **A-03 is deferred.** No machine-local input (flag, environment, file or default) is passed, so `effective.machine` is null. Passing `DAYFLOW_AUDIT_HOME` would turn a relative value from "store unavailable" into a startup error.
```

---

## 8. `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md` (section 18)

**Edit 8.1 (named deferrals table, lines 324-334)**

OLD:
```
| C-12 serialization, V-07 equality, T-07 `requested_*`, A-04 `requested_*` and `observed_*`, A-07 per-migration | consumer migration |
| T-08 task-end text, L-03 | launcher migration |
| L-04 record and resume part, L-05, L-06, A-01/A-03/A-05/A-06 record writing | resume and `config-resolution` audit records (not written by the loader) |
```
NEW:
```
| C-12 serialization, V-07 equality, T-07 `requested_*`, A-04 `requested_*` and `observed_*`, A-07 for the remaining consumers | remaining consumer migration |
| T-08 task-end text | launcher migration |
| A-03 | machine-local inputs (none are passed; `effective.machine` is null) |
```

**Edit 8.2 (insert after the deviations list, i.e. before `Named deferrals (not covered, not delivered):`)**

OLD:
```
Named deferrals (not covered, not delivered):
```
NEW:
```
### Coverage by the startup and resume tests

`tests/config-runtime.test.mjs` (titles carry RT IDs; `tests/plugin.test.mjs` and `tests/config-contract.test.mjs` were updated for the changed texts and the packaged loader) covers these cases for the plugin runtime. Tests ran on isolated temporary repositories. This records coverage only and claims no CI result.

| Cases | Covered by |
| --- | --- |
| L-03 | RT-22: resume rejects `--base` and `--branch` and refuses a different branch |
| L-04 (record and resume part) | RT-14 and the RT-18 root case: the exact "record is outside tasks.root" text |
| L-05 | RT-18: "configuration not recorded", adoption from the resume onward, no backfill |
| L-06 | RT-10 (unchanged), RT-11 (changed, appended with the changed sources), RT-12 (invalid or removed), RT-13 (fixed-field conflicts) |
| A-01, A-06 | RT-01, RT-16, RT-17: record shape, hashed evidence, warnings in the evidence |
| A-05 | RT-05, RT-12: a failed resolution writes nothing |
| A-04 (`configured_*` only) | RT-24: the hook reads the latest verified record |
| A-07 (migrated consumers) | `workflow.test.mjs` passes unchanged |
| AT-06 (part) | RT-01 to RT-15, RT-18 and RT-22. Launch arguments are verified, but only for startup and resume. |

Deviations from the oracle text and plan:

- **A-05** is read as "diagnostics printed, no record". Failures are not recorded.
- **A-01/A-06** evidence holds the loader's `resolution` and `warnings` only. `applied_overrides` has launch-argument entries and no user-instruction entries.
- **L-06** appends only for the project file or the shared label; a platform difference is a summary note.
- **L-03 / task identity**: an edited `task.json` is a hard stop ("task.json is immutable; restore it from git").

Named deferrals (not covered, not delivered):
```

---

## 9. `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_AUDIT_RECORDS.md`

Insert before `## Generated views and recovery`:

OLD:
```
local-complete and its actual verification evidence.

## Generated views and recovery
```
NEW:
```
local-complete and its actual verification evidence.

The installed plugin runtime also writes an additive `config-resolution` event, never through `--input`, for repositories with a committed `kordrun.config.json`. It keeps the same hashed-evidence rules and changes no worker, follow-up or delivery state. Tasks without it are reported as "configuration not recorded". See [plugin/docs/AUDIT.md](../plugin/docs/AUDIT.md). This imported guide's commands use `tools/workflow/task-record.mjs` directly, which has no configuration awareness of its own.

## Generated views and recovery
```

---

## 10. `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md`

**Edit 10.1 (status, line 4; replace this substring only)**

OLD:
```
Step 3: contract designed; the loader slice of step 5 is implemented, but no workflow tool consumes the configuration yet.
```
NEW:
```
Step 3: contract designed; the loader slice of step 5 is implemented, and plugin task startup and resume now consume it.
```

OLD:
```
Next: migrate consumers to the step 5 configuration loader and finish the remaining generalization.
```
NEW:
```
Next: migrate the remaining consumers to the step 5 configuration loader and finish the generalization.
```

**Edit 10.2 (step 3, line 32; replace this substring)**

OLD:
```
The step 5 loader slice now implements it ([CONFIG_LOADER.md](CONFIG_LOADER.md)), but no launcher, recorder, validator, skill or CI check reads a project configuration file yet, and no active project file exists. Consumer migration belongs to step 5.
```
NEW:
```
The step 5 loader slice now implements it ([CONFIG_LOADER.md](CONFIG_LOADER.md)), and the plugin runtime's task startup and resume read a committed project file. No validator, test or CI skill or CI check does, and no active project file exists in this repository or Dayflow. Remaining consumer migration belongs to step 5.
```

**Edit 10.3 (step 5 progress, line 42)**

OLD:
```
   *Progress (loader slice).* Delivered: strict JSON parsing, schema validation, merge of shared defaults, project file, explicit machine-local inputs and task overrides, cross-field rules, safe resolution metadata and a command-selection helper, with committed tests intended for Linux and Windows CI. Not delivered: launcher, task recorder, fingerprint root, validator profiles and test/CI skill migration; an active Dayflow `kordrun.config.json`; `config-resolution` audit records and raw launch-argument recording; the machine-local file format; shell rendering; the `dayflow-*` and `DAYFLOW_*` rename; Dayflow resolution-equality checks (validation cases E-01 to E-10).
```
NEW:
```
   *Progress (loader slice).* Delivered: strict JSON parsing, schema validation, merge of shared defaults, project file, explicit machine-local inputs and task overrides, cross-field rules, safe resolution metadata and a command-selection helper, with committed tests intended for Linux and Windows CI.

   *Progress (startup and resume slice).* Delivered in the plugin runtime: configured remote, default and protected branches, new-task base, branch prefixes, task root and scratch directory for `start`; validation of the target base/branch configuration in a temporary worktree; immutable `config-resolution` records and raw launch arguments in `task.json`; re-resolution on every resume, with historical-task adoption; custom task root in bind, record, report, hook capture and the fingerprint exclusion; the loader, defaults and schema in the installed plugin artifact; and a coordinator summary of enforced settings, guidance and values that are not applied ([CONFIG_LOADER.md](CONFIG_LOADER.md)). Tests: `tests/config-runtime.test.mjs`; hosted CI results belong to the pull request.

   *Not delivered.* Validator profiles and the test/CI skills, and the legacy start-task CLI; execution and shell rendering of configured commands; CI readiness; applying configured model, effort or `max_turns` to dispatches; recording user-instruction overrides; machine-local inputs and file format (A-03 deferred); the `.dayflow/agent-audit` store and the `dayflow-*` and `DAYFLOW_*` rename; an active Dayflow `kordrun.config.json` and its resolution-equality checks (E-01 to E-10).
```

**Edit 10.4 (reference, line 110)**

OLD:
```
(loader implemented; consumers not migrated)
```
NEW:
```
(loader implemented; consumed by task startup and resume only)
```

---

## 11. `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`

**Edit 11.1 (line 61)**

OLD:
```
The follow-up is appended under `docs/tasks/<task-id>/follow-ups/F001/`; parent worker records remain
```
NEW:
```
The follow-up is appended under `<task-dir>/follow-ups/F001/` (`docs/tasks/<task-id>`, or
`<tasks.root>/<task-id>` when the project configures it); parent worker records remain
```

**Edit 11.2 (lines 75-77)**

OLD:
```
The skill reads the current project's instructions and the installed shared protocol. It prepares
ignored scratch paths, starts a new branch unless one is explicitly supplied, and binds the actual
```
NEW:
```
The skill reads the current project's instructions and the installed shared protocol. It prepares
the ignored scratch directory (the configured one, or `.kordrun/`), starts a new branch unless one is explicitly supplied, and binds the actual
```

**Edit 11.3 (Bootstrap limits, lines 84-93)**

OLD:
```
## Bootstrap limits

- Fixed defaults: `origin`, its advertised default branch, `docs/tasks/`, `feat/` and `bug/`.
- The configuration loader exists in `tools/workflow/` ([CONFIG_LOADER.md](CONFIG_LOADER.md)) but the
  bootstrap does not call it, and it is not part of the installed plugin artifact. New tasks refuse
  `kordrun.config.json` rather than silently ignoring policy.
- `.kordrun/` and legacy-compatible `.dayflow/` scratch entries are added only to Git's local exclude
  file when needed. No workflow copies or active configuration are added to the consuming repository.
- Repository-specific tools and manual acceptance come from its instructions, not inferred defaults.
- The full plugin/configuration migration and Dayflow pilot remain future roadmap acceptance.
```
NEW:
```
## Configured and unconfigured projects

- Without `kordrun.config.json`: fixed defaults `origin`, its advertised default branch, `docs/tasks/`,
  `feat/` and `bug/`. Existing tasks resume unchanged and report "configuration not recorded".
- With a committed, valid `kordrun.config.json` at the repository root, `prepare`, `start`, `resume`,
  `bind`, `record`, `report` and `fingerprint` use it ([CONFIG_LOADER.md](CONFIG_LOADER.md); the loader
  is in the installed artifact). Enforced: `repository.remote`, `default_branch`, `protected_branches`,
  `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` (tasks live at `<tasks.root>/<task-id>`;
  fingerprint excludes exactly that) and `tasks.scratch_dir`. An invalid, untracked or modified file
  stops the command with diagnostics; there is no fallback to bootstrap defaults.
- `start` validates the configuration of the selected base/branch in a temporary detached worktree
  outside the repository before switching (this is a full checkout and runs the repository's
  post-checkout hook and filters), and refuses a base that adds or removes the file or changes enforced
  settings. A failure after the switch writes no task files, rewinds nothing and prints the exact state
  and manual commands.
- Each configured task keeps raw launch arguments and immutable `config-resolution` records. `resume`
  re-resolves on every call and appends only when the project file or shared label changed; it stops on
  invalid or missing configuration, uncommitted file edits, identity conflicts, an edited `task.json`
  and an unsupported root move. A historical task adopts configuration at its first resume in a
  configured repository, with no backfill.
- Not enforced or not migrated: commands, verification rules, required CI checks, manual acceptance,
  docs, concurrency and delivery mode are guidance only and never executed; configured model, effort
  and `max_turns` are listed as not applied; user-instruction overrides, machine-local inputs, the
  `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy start-task CLI, validator profiles, CI
  readiness, shell rendering and any active Dayflow configuration remain unmigrated.
- A configured `scratch_dir` must already be ignored. The `.kordrun/` fallback and the `.dayflow/`
  store are added only to Git's local exclude file when needed. No workflow copies or active
  configuration are added to the consuming repository.
- Repository-specific tools and manual acceptance come from its instructions, not inferred defaults.
- The full plugin/configuration migration and Dayflow pilot remain future roadmap acceptance.
```

**Edit 11.4 (line 98)**

OLD:
```
the consuming repository's `docs/tasks/<id>/`. Use the installed recorder; its evidence hash checks remain intact, with additive numbered follow-up events. New task metadata records the installed plugin version/hash; a direct source invocation
```
NEW:
```
the consuming repository's task directory (`docs/tasks/<id>/`, or `<tasks.root>/<id>/`). Use the installed recorder; its evidence hash checks remain intact, with additive numbered follow-up and `config-resolution` events. New task metadata records the installed plugin version/hash; a direct source invocation
```

---

## 12. `c:\Users\mmiha\Programming\kordrun\README.md`

**Edit 12.1 (status, lines 6-10)**

OLD:
```
**Status: user-level task/bug/follow-up workflow bootstrap and configuration loader implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). No consumer uses it yet: the launcher, bootstrap, audit recorder,
skills and CI-readiness logic do not read the file. Consumer migration, `config-resolution` audit records,
the machine-local file format, shell rendering and collector installation/update packaging remain unimplemented.
```
NEW:
```
**Status: user-level task/bug/follow-up workflows, configuration loader and configuration-aware task startup and resume implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). The plugin runtime consumes it for task startup and resume: a committed,
valid file sets the remote, branches, task root and scratch directory, and each task keeps immutable
`config-resolution` audit records. Remaining consumer migration (validator profiles, the legacy start-task CLI, test and CI
skills), commands and shell rendering, CI readiness, applying configured model profiles, user-instruction override recording, the
machine-local file format, the `DAYFLOW_*` rename, Dayflow activation and collector installation/update packaging remain unimplemented.
```

**Edit 12.2 (lines 41-42)**

OLD:
```
The bootstrap uses `origin`, its default branch and `docs/tasks/`; it still refuses an active
`kordrun.config.json` because it does not call the loader yet. No global permission changes or npm publication are needed.
```
NEW:
```
Without `kordrun.config.json` the workflows use `origin`, its default branch and `docs/tasks/`. A committed, valid
file is enforced for startup and resume, and an invalid one stops the command instead of falling back. No global
permission changes or npm publication are needed.
```

**Edit 12.3 (layout, lines 47-48)**

OLD:
```
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now, plus the
  unconsumed configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`).
```
NEW:
```
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now, plus the
  configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`)
  and `project-context.mjs`, its only runtime consumer.
```

---

## 13. `c:\Users\mmiha\Programming\kordrun\AGENTS.md` and `CLAUDE.md` (consistent)

**AGENTS.md edit 13.1 (lines 11-15)**

OLD:
```
Step 4 preserved the extracted implementation. The owner brought forward a minimal user-level
workflow bootstrap; see docs/USER_WORKFLOWS.md. The step 5 configuration loader slice exists in
tools/workflow/config-*.mjs (docs/CONFIG_LOADER.md); consumer migration and the remaining
plugin/service acceptance belong to later work. Do not describe inactive templates, unmigrated
consumers or untested platform support as operational.
```
NEW:
```
Step 4 preserved the extracted implementation. The owner brought forward a minimal user-level
workflow bootstrap; see docs/USER_WORKFLOWS.md. The step 5 configuration loader slice exists in
tools/workflow/config-*.mjs (docs/CONFIG_LOADER.md), and plugin task startup and resume consume it
through tools/workflow/project-context.mjs. Other consumer migration and the remaining plugin/service
acceptance belong to later work. Do not describe inactive templates, unmigrated consumers or untested
platform support as operational.
```

**AGENTS.md edit 13.2 (lines 43-45)**

OLD:
```
The loader exists, but no launcher, bootstrap, recorder, skill or CI check consumes it, so the bootstrap
still refuses an active kordrun.config.json. Do not
activate the imported Dayflow templates or install/update collector services as a workflow side effect.
```
NEW:
```
A committed, valid kordrun.config.json is resolved by plugin startup and resume and recorded as
config-resolution evidence; an invalid one stops the command, with no fallback to bootstrap defaults.
Commands, verification and CI settings, configured model profiles, user-instruction overrides, machine-local inputs,
validator profiles and the legacy start-task CLI are not migrated. This repository has no active
kordrun.config.json. Do not
activate the imported Dayflow templates or install/update collector services as a workflow side effect.
```

**CLAUDE.md edit 13.3 (lines 12-13)**

OLD:
```
reconstructed context and replacements honestly. The config loader exists (docs/CONFIG_LOADER.md),
but no workflow consumes it yet; the bootstrap still refuses an active kordrun.config.json. Do not
```
NEW:
```
reconstructed context and replacements honestly. The config loader (docs/CONFIG_LOADER.md) is consumed
only by plugin task startup and resume, which enforce a committed kordrun.config.json and record
config-resolution evidence; other consumers are unmigrated. Do not
```

---

## Open points for the coordinator

- **Edit 7.4 stray sentence.** It ends with an explanatory parenthetical that is not meant to be applied. Only the heading line changes.
- **RT-21 is not named in the 8.2 table.** It covers the updated bootstrap plugin tests (`tests/plugin.test.mjs`), which have no RT-labelled title. The 8.2 table does not cite them.
- **"Tests ran on isolated temporary repositories".** This rests on the T1 and I1 reports, which say Windows only, Node 26. I did not independently run anything. Per T1, RT-25 `summary`/`changedSources` signatures were guessed and passed.
- **What I did not claim.** The suite has not been proven on Linux. A real `git worktree remove` failure from Windows file locks, a detached-HEAD recovery line and a real `/kordrun:` invocation are untested. The T1 report lists these as untested. The docs here do not claim them.
- **Unchecked claim in 3.2.** "Credential-shaped strings are `<redacted>`" comes from plan RT-17 and the loader's redaction rules. I did not re-verify it in `task-record.mjs`.
