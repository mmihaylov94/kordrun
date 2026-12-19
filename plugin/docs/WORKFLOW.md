# Shared execution protocol

Both providers use the routes, roles, evidence and gates here. Claude uses the native
bindings described below. For Codex use [CODEX.md](CODEX.md) for entry points, session
handling, dispatch settings, permissions and telemetry throughout the shared protocol.

Without a kordrun.config.json this bootstrap uses origin, its advertised default branch, docs/tasks/,
feat/ and bug/ prefixes, and reports "configuration not recorded". A valid kordrun.config.json at the
repository root is resolved by the runtime for prepare, start, resume, bind, record, report and
fingerprint. It enforces the remote, default and protected branches, new-task base, branch prefixes,
tasks.root and tasks.scratch_dir, and each task records immutable config-resolution evidence. An
invalid file stops any of those commands with its diagnostics; there is never a fallback to bootstrap
defaults. prepare, start, resume and bind, and record for a configured task, also require the file to be
committed and unmodified (record for a bootstrap task that has not adopted configuration does not load it);
the read-only report and fingerprint do not. Other settings are guidance only (see Configuration
summary). Existing bootstrap tasks resume with their recorded settings. Project guidance determines
checks and manual acceptance.

## Entry and recovery

### One message is enough

Accept the command and its entire multiline prompt in one user message. This works through direct
slash-command dispatch or Claude's Skill tool when the command is part of pasted text. Require the
user's explicit request to run the task/bug/follow-up workflow; ordinary coding requests, documentation or
quoted examples are not authorization. Loading the skill does not require another confirmation.

Use the complete supplied arguments as the request. If arguments are empty or abbreviated during
routing, recover the full request from the invoking user message; never drop the lines after the
command or ask the user to paste text already supplied. A command without any request or existing
task needs a question for the missing scope, not a second invocation. Never invoke this skill again
or launch a nested Claude process to bootstrap it.

A leading <task-dir> (docs/tasks/<task-id>, or <tasks.root>/<task-id> in a configured repository)
selects an existing task. Any remaining text, including subsequent
lines, is follow-up scope for that task. Validate its branch/workflow with runtime resume, save the
exact new user message in the next numbered follow-up folder and use FOLLOW_UP.md for bounded
new instructions (read that file directly; do not recursively invoke another skill). A bare task path
resumes the next unfinished phase; it does not invent a follow-up request. Do not create a new task, overwrite the original prompt, or ignore follow-up text because
the previous delivery was finished. Keep the original task.json identity and runtime artifact; if
the installed artifact changed since the previous session, append its current version/hash as
session evidence instead of rewriting historical metadata.

### Context and runtime

A new task needs a fresh conversation. The user request, skill loading and startup discussion for
that same task count as one fresh entry, not prior work. A skill cannot clear its own context. If the
conversation contains unrelated previous work, preserve the request in an ignored scratch file, ask the user to /clear, then invoke
again with that file. Do not claim context was cleared. Do not use personal memory to replace the
current request, project instructions or audit. No global memory/permission setting is changed.

Resolve <plugin-root> from the invoking skill's substituted CLAUDE_PLUGIN_ROOT. Run packaged tools
by absolute path from the consuming project, never a project-relative tools/workflow path.
Run runtime prepare before saving the prompt or starting. It prints {configured, scratch_dir,
store_dir}; save the exact prompt and any recorder input under the reported scratch_dir. A configured
scratch_dir must already be Git-ignored (the loader checks it), so prepare creates it and writes no
exclude. Without configuration the fallback is .kordrun/, which prepare adds, with the .dayflow/
binding store, to Git's local exclude file; a prompt saved there before prepare makes start report a
dirty tree. It never changes committed project configuration.
Invoke runtime start <slug> --prompt-file <file>
--workflow feature|bug, forwarding explicit --branch/--base safely as separate arguments.
No --branch means a new branch. Existing named branches are reused with fetch/fast-forward only.
No stash, reset, forced switch, default-branch work or inferred branch reuse. Concurrent work uses
a separate worktree. A conflicting occupied branch is a blocker.

In a configured repository start takes the remote, default and protected branches, new-task base and
prefixes from the configuration. It refuses a base/branch that adds or removes kordrun.config.json,
and one whose enforced settings or project.id differ from the checkout's, even when the file would
otherwise validate; start from a checkout of that commit instead. Otherwise the target configuration
is validated in a temporary detached worktree outside the repository (a full checkout that runs the
repository's post-checkout hook and filters). Only while its path is still a real directory inside
this run's temporary parent is it removed, with `git worktree remove --force`; a link or outside path
is never removed through. If that removal fails, only this run's own worktree directory and its single
administrative entry are removed, after ownership is verified; there is no `git worktree prune` and
no repository-wide sweep. Its path is scrubbed from all output, task records
and evidence, with one exception. If anything of ours remains or cannot be checked, start fails before
the switch (exit non-zero, nothing checked out, no task files, no records). The output keeps the
original validation outcome and prints the exact paths with narrowly scoped recovery commands; for a
link it says to remove only the link itself first. A hook or filter failure at that step refuses
start with nothing checked out. A failure after the real
switch writes no task files, rewinds nothing and prints the "stopped after switching" output with the
exact state and manual commands. task.json is written last, so a directory without it, or a
configured one without a config-resolution record, is incomplete and never treated as initialized.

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
Bind the actual substituted Claude session with runtime bind <task-dir> --session <actual-id>
before delegation. Never invent a session ID. This opts only that session into lifecycle capture.
Registration uses an existing compatible collector store when available; no receiver/service is
installed or started. Missing telemetry remains unavailable. Runtime report exports observed data.

### Configuration summary

start and resume print a `configuration` member built from the resolved effective settings, never the
raw file and with no absolute path. Read it before delegating.

- `enforced`: remote, default_branch, protected_branches, new_task_base, branch_prefixes, tasks_root,
  scratch_dir. The runtime applies these.
- `guidance`: commands (IDs, argv, cwd; executed by the runtime only through `verify run`), verification rules, required CI
  checks, manual acceptance, docs, concurrency, delivery mode. Follow them on top of project
  instructions; they never relax a shared gate. Commands, verification rules, manual acceptance and
  docs are consumed by `verify`, required CI checks by `ci-readiness` and the remote and branch values
  by `delivery-context` (below). The recorder enforces concurrency (a dispatch that would exceed
  max_active_agents or max_implementers is refused with "concurrency cap: <n> active agents exceed
  max_active_agents <m>", or the same form for implementers) and the local-commit delivery mode (below).
- `profiles`: per role, the fresh-dispatch evaluation of model, effort and max_turns (configured,
  installed, value, via and status: "to send as parameter", "installed definition file", "installed
  definition file; cap lower (warning)" or "blocked", with diagnostics), plus `blocked_roles`. Bring
  blocked roles and lower-cap warnings to the user at clarification. A blocked role does not stop start
  or resume. Dispatch as described in Dispatch profiles. For a configured task the hook records
  configured_* from the latest verified config-resolution record, or null when it cannot be read;
  observed_* is unchanged.
- `unmigrated`: what the configuration does not yet control (see docs/CONFIG_LOADER.md, Not delivered).
- `notes`: for example a platform that differs from the latest record (reported, not recorded) and
  "launch arguments not recorded; --base/reuse consistency not verifiable" for adopted tasks.
- `overrides` (resume): `applied` and `superseded` task-layer overrides of the latest resolution.

### Task overrides

A user instruction that changes this task's configuration is recorded, never applied silently. Save
`{pointer, value, evidence_path, quote}` in the scratch directory, where `evidence_path` is the
task-relative file holding the instruction (the prompt or a Q/A file) and `quote` its exact words, and
run `runtime override <task-dir> --input <file>`. Overridable pointers are those the loader accepts at
the task layer: `/task/delivery_mode` (only `local-commit`; pull-request delivery is the default and is
never recorded as an override), `/task/extra_verification`
(command IDs, additive), lower caps for `/concurrency/max_active_agents`, `/concurrency/max_implementers`
and `/agents/profiles/<role>/max_turns`, and `/agents/profiles/<role>/model` or `effort`; the loader
refuses anything else (fixed launch values, raised caps, removed gates).
The runtime finds the quote in the file, re-resolves the configuration with the override, then appends a
stored-only `task-override` record (`O001`, `O002`, ...; a later override of the same pointer names the
one it supersedes) and a `config-resolution` record with phase `override`. If another Kordrun command is writing to the
task, override and resume exit 3 `task-locked` with nothing changed: retry when it finishes. A lock is taken over
(and reported in `stale_lock` or the resume notes) only when its process has exited in the same process space; there
is no timeout. An older, malformed, foreign-space (another OS, WSL distribution, container, machine or boot) or
unverifiable lock also exits 3 `task-locked` and its message says the holder cannot be checked. Never remove the lock
yourself: show the message to the user, who removes `<git-dir>/kordrun/locks/<name>.lock` (and `<name>.lock.takeover`
if it exists; a takeover is serialized by that exclusive claim file, and an existing claim also exits 3 `task-locked`)
only when sure no Kordrun command is running on the task in any environment sharing the checkout, then retries.
`<git-dir>` is the output of `git rev-parse --git-dir` (in a linked worktree `.git` is a file). Output `kordrun-override`:
`override_id`, `record`, `resolution_record`, `applied_overrides`, `superseded_overrides`,
`set_aside_evidence` (leftover evidence of a killed earlier write, moved to
`config/NNN-resolution.orphaned-<k>.json`, never deleted; else null), `stale_lock` and
`blocked_roles` (`{role, cap, installed_max_turns}` where a lower turn cap blocks the installed
definition; raise it with the user). Exit 0 recorded, 1 the configuration refuses it (keep the
configured value and tell the user), 2 invalid input (`override-input`, `override-quote-not-found`,
`override-evidence-path`), 3 a precondition. Every later command re-applies recorded overrides; if an
instruction file changes after its override was recorded, they stop with precondition
`override-evidence-changed`. The recorder refuses `task-override` input.

### Dispatch profiles

Before every `kordrun:` Agent call or SendMessage resume, in configured and unconfigured tasks:

1. Run `runtime dispatch-profile <task-dir> --role <role> --worker <worker-id>`. The decision is
   `dispatch`, `resume`, `replacement-required` (with a generated `reason`) or `blocked` (exit 1).
   Exit 2 is invalid input; exit 3 is a precondition (`config-changed-unresolved`: run `resume` first).
2. Before dispatching, raise any `env.*` or `max_turns.installed-lower` warning not yet shown to the
   user in this session. Environment warnings name only the variable: `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`
   and `CLAUDE_CODE_EFFORT_LEVEL` override parameters and definitions (documented), while
   `CLAUDE_CODE_SUBAGENT_MODEL` ranks below a sent alias. They are read from the runtime's inherited
   environment; a missing variable there does not prove it is absent from Claude's own process.
3. Record the dispatch with the output's `mode` and verbatim `profile_evidence` (a replacement also
   records its `reason`; for `replacement-required`, including a legacy anchor, that is the generated
   `reason` verbatim). This is the gate: the recorder recomputes the evidence and rejects a blocked
   role, a mismatch or a mode that does not match the decision. Unconfigured tasks record no evidence.
4. Immediately call Agent with exactly `agent_parameters` (`{}` when unconfigured), or for `resume`
   SendMessage to `runtime_id` with no settings. A resume sends nothing; its anchor's settings persist.

Never record a dispatch after the call. A rejected record means no dispatch: rerun dispatch-profile
(after `resume` if the configuration changed) and, if it still fails, record a checkpoint with the
error. A call not made, or one that fails before the agent starts, gets a `cancelled` or `failed`
result. `blocked` means no record and no dispatch: record a checkpoint whose open item quotes the
diagnostic and report it. The remedy is a committed configuration change followed by `resume`, or a
user-installed plugin update; a gate that needs the role cannot pass. A replacement made for another
reason uses `fresh_agent_parameters` and `fresh_profile_evidence` and keeps its own free-text reason.
Profile-driven replacements are new identities and never reset repair-round limits.

Meanings: configured values come from the verified config-resolution record in use. Requested values
(`profile_evidence.requested`) are runtime-computed values to send (model alias sonnet, opus, haiku or
fable, and effort) or values read from the installed definition file (`via: definition`: maxTurns
always; a full model ID or `inherit` only when that file declares it exactly). A resume records
`requested: null` with the anchor's `in_effect`. The hook shows what the call actually sent and
observed values come from telemetry; runtime report shows them side by side.

Turn limit (two live samples): one turn was one model request. At the cap the Agent returns a partial
result through its completion notification ("SendMessage to continue"); no hook carries a turn count
or stop reason. Record outcome `partial` and continue by resume under the rules above. The cap applies
per run, including each resumed run; a resumed run and an automatic continuation were not refused by
the earlier count, but a full fresh budget for a resumed run was not exercised. Whether the running session reloaded a changed installed
definition cannot be verified; the installed artifact's agents/<role>.md is the evidence used. The
Agent `model` parameter overriding a definition is documented, not live-observed for kordrun agents.

### Project skills and specialist agents

At scoping (after start or resume, before the first dispatch of the scope) run
`runtime routing <task-dir> [--role <role>] [--tags <t1,t2>]`. It is read-only and writes nothing; exit 2 is
invalid input, exit 3 a precondition (`config-changed-unresolved`: run `resume` first; `task-invalid`). Output
`kordrun-routing` (schema 1):

- `skills.eligible`: only root `.claude/skills/<dir>/SKILL.md` files that are tracked in HEAD, unmodified,
  whose frontmatter `name` equals `<dir>`, that have a `description`, and whose `disable-model-invocation`
  is absent or `false`. Each entry is `{name, path, purpose, user_invocable, sha256}`; `purpose`
  is the description, at most 200 characters. `user-invocable: false` stays eligible (metadata only).
  Frontmatter keys are read in YAML's plain, single-quoted and double-quoted forms, with optional spaces
  or tabs before the colon. The invocation setting is read strictly and fails closed: it counts only when
  exactly one frontmatter line mentions `disable-model-invocation`, and that line is a column-0 key line
  (`disable-model-invocation`, `'disable-model-invocation'` or `"disable-model-invocation"`, optional
  spaces before `:`, then a space or tab) with the plain value `true`/`True`/`TRUE` (manual-only) or
  `false`/`False`/`FALSE`, optionally followed by a ` #` comment. Anything else is undetermined and
  excluded as `manual-only-unparsed`: a quoted or other value, an empty value, a value on the next line,
  a continuation line or block scalar, `key:value` without a space, an indented or repeated key, any other
  line naming the setting (in any letter case), and, at the start of any frontmatter line, a complex (`?`),
  flow (`{`, `[`), tagged, anchored, aliased or merge (`<<`, `'<<'`, `"<<"`) key or a double-quoted key with
  an escape. A `description` must be on its key line or in a `>`/`|` block (a plain description continued
  on indented lines below an empty key line is not read), and a description that YAML reads as null (empty,
  `~`, `null`/`Null`/`NULL`, a `#` comment) or that starts with `[`, `{`, `!`, `&` or `*` counts as missing;
  a quoted description must be one balanced `'...'` or `"..."` value, optionally followed by a ` #` comment,
  and is unquoted and trimmed (blank, unbalanced or followed by other text counts as missing). Otherwise
  the skill is excluded as `description-missing`.
- `skills.excluded`: `{name, path, reason}` with reason `manual-only`, `manual-only-unparsed`,
  `frontmatter-unparsed`, `name-mismatch`, `name-invalid` (a directory name outside the lowercase
  `a-z0-9-` id pattern; it is neither read nor passed to git), `description-missing`, `untracked` or
  `modified`. A manual-only
  skill is never selected; only the user invokes it.
- `recorded`: per worker, the recorded `agent` and `skills` with the anchor dispatch they come from
  (`agent_from`, `skills_from`) and an advisory `drift` list (a skill or definition changed, missing,
  untracked, modified, manual-only, manual-only-unparsed, description-missing or renamed since it was
  recorded).
- `agents`: null unless `--role` is given (below).

**Skills.** Code decides eligibility; the coordinator decides which eligible skills fit each work item,
from their purpose and the project's standing guidance (AGENTS.md/CLAUDE.md). Put only each selected
skill's path and purpose in that worker's brief (the recorder checks that the path occurs in the prompt
file); never paste the skill's content. The worker reads the skill on demand and reports per skill whether
it applied it. A task that needs no skill records `skills: []` or omits the field. On resume reuse the
recorded selection from `recorded`: omit `skills` (inherited) or restate it exactly; a different selection
needs a replacement. A replacement that omits `agent` or `skills` inherits the worker's current values (restate
`agent` with the current hash when the inherited project agent's definition has changed); a new dispatch that
omits them means the built-in agent and no skills. A follow-up reuses recorded selections the same way.

**Specialist agents** (configured version 2 tasks that declare `agents.specialists`). For a slot run
`runtime routing <task-dir> --role <role> --tags <tags>`, choosing the work item's tags from `vocabulary`
(the tags declared by specialists for that role). A candidate declares the role, shares at least one tag and has a definition
`.claude/agents/<name>.md` at the repository root that is tracked, unmodified, whose frontmatter `name`
matches and whose `description` is present and not blank, by the same rule as for skills (on its key line
or in a `>`/`|` block; not null, `~`, a comment, or a flow, tag, anchor or alias form). Otherwise it is
excluded as `description-missing`, and `dispatch-profile --agent` blocks it with
`agent.definition-description-missing`. Candidates are ranked by tag overlap, then declaration order; each `decision` (`dispatch` or
`blocked`) is the dispatch-profile evaluation of the logical role's profile against the specialist's
definition, so its `maxTurns` must be present and within the role's cap. `selected` is the first `dispatch`
candidate, otherwise the built-in `kordrun:<role>` with `fallback_reason` (`unconfigured`,
`no-specialists-declared`, `no-tags`, `no-eligible-specialist` or `candidates-blocked`). Unconfigured
tasks always use the built-in agents.

A specialist fills an existing slot of the logical role and never adds one: the dispatch keeps
`role: kordrun:<role>` and the worker ID, so route limits (one implementer identity on a lightweight
route), concurrency caps, repair limits and reviewer independence apply unchanged; the loader refuses a
specialist that declares both writer and independent (code-reviewer, plan-critic) roles. The coordinator
may decline `selected` with a reason (for example a user instruction not to use a specialist); record that
dispatch as `builtin` with the reason. For a project agent, pass `--agent <name>` to dispatch-profile (it
must be declared for the role in the latest resolution, otherwise exit 2 `usage.agent`); `--agent
kordrun:<role>` names the built-in agent explicitly. Without `--agent` a new worker gets the built-in agent
and an existing worker keeps its anchor's agent (a resume is evaluated against the anchor's recorded
definition; later drift is advisory). A `--agent` that differs from the anchor's agent gives
`replacement-required` with a generated reason naming the old and new agent, and a blocked profile (exit 1)
takes precedence over a replacement. If the anchor's specialist is no longer declared for the role,
dispatch-profile is blocked (exit 1, `agent.not-declared`); rerun it with `--agent kordrun:<role>` to replace
the worker with the built-in agent. The recorder still accepts a plain resume of such a worker, so
dispatch-profile is the stricter gate. For a project agent the output carries `agent` and
`agent_type: <name>`: call Agent with that agent type and exactly `agent_parameters`, and record the
dispatch with the `agent` field. Record fields, recorder checks and views: AUDIT.md, Agent, skills and
reported application. These fields need a runtime whose `runtime help` lists `routing`; one record with
them makes an older runtime refuse the whole task. Fixture-tested only; no live acceptance.

### Configured verification, delivery and CI

For a configured task run `runtime verify context <task-dir>` first (`configured: false` means project
guidance applies unchanged). The coordinator writes a decisions file (each rule, manual_acceptance entry
and conditional docs entry decided once with a concrete reason; `additional_commands` may add command
IDs, never remove any). The single check runner calls `verify select <task-dir> --decisions <file>
--shell powershell|posix` and runs each printed line unchanged, one per shell-tool call, in order,
never in parallel. Prompts and results name only IDs and the shell; rendered lines, absolute paths and
the repository root are never copied into the audit (`verify check` rejects them). The runner saves an
immutable `evidence/NNN-verification.json`; `verify check <task-dir> --evidence <file>` prints its
status (`current` or `stale`), verdict (`passed`, `failed`, `incomplete` or `review-only`) and
`evidence_sha256`, which the result quotes. Only `current` with `passed` clears the local gate. A
`review-only` verdict (no command ran) is accepted only with every applicable review-only rule
reviewed and is never "verification passed". Results are runner-reported; nothing proves the commands
ran. Capture `gh` output and manifests through the Bash tool or PowerShell 7. Commit configuration
changes first so verification runs on committed configuration.

Delivery uses `delivery-context <task-dir>` (configured values from the latest verified resolution,
otherwise `origin`, the task's default branch, `feat/` and `bug/`). `ok: false` stops delivery and lists
`problems[]` (wrong branch, a default, protected or remote-HEAD branch, a missing remote, a URL that
does not name the configured slug); URLs are never printed. It always reports `delivery_mode`. For a
local-commit task (recorded override) it returns `argv: {}` and the note "committed locally; CI not run;
not ready", omits remote problems, and the recorder accepts only a `local-complete` delivery ("local-commit
task: only local-complete delivery is allowed"); stop after the local commit with that note. CI uses
`ci-readiness <task-dir> --input <bundle>` over saved observations and reports `ready`, `pending`,
`unverified` or `blocked` (a PR that is not open is blocked; a local-commit task is blocked with reason
code `local-commit` without reading the bundle). The workflow inventory is derived from the files under
.github/workflows at the intended head (literal name; applicability: a pull request to the default branch,
or a push trigger whose literal branch list names the task branch; job and literal
matrix check names); the bundle carries only `decisions[]` for facts reported undeterminable, and a
bundle with `workflow_inventory` or `inventory` is exit 2 `bundle-inventory-replaced`. A decision is
`{file, fact: "applicability", applicable, reason}`, `{file, fact: "job:<job key>", expected_checks,
reason}`, or `{file, fact: "name", name, reason}`, the last only when the workflow name is undeterminable
(an expression, a plain value YAML types as a number, boolean or null, or a file the scanner cannot
parse). Each is echoed in the workflow note with the `decision: ` prefix; a decision for a derived fact
is exit 2 `decision-for-derived-fact`. An undeterminable
fact without a decision keeps the decision unverified. For all three commands exit 3 is a precondition
(run `resume`, fetch the head) and exit 2 invalid input. Readiness covers the whole PR, including
earlier tasks' open items, and never merges.

For a version 2 configuration `verify select` also accepts `[--prior <evidence>] [--context <file>]`. It prints a
`route` with an action per command (`run`, `reused` or `covered`) and its explanations; the runner executes only the
`run` lines and quotes the route in the result. The version 2 evidence template carries `route` and `reused_results`
unchanged and a `device` section when device acceptance applies; `verify check` also prints `device_status` and
`route_summary`. `ci-readiness` reads `device_status`: `device-failed`, `device-blocked-environment` and
`device-unknown-status` are blocked, `device-incomplete` is pending. These are fixture-tested only.

### verify run and ci wait

For a version 2 configuration, prefer one call: `runtime verify run <task-dir> --decisions <file> --shell
powershell|posix [--prior <evidence>] [--context <file>] [--annotations <file>] [--timeout-minutes <n>]
[--wait-minutes <n>] [--rerun --reason <text>]`. It computes the same selection, route and run lines as `verify select` and executes only the `run`
entries, one after another through the declared shell (stdin closed; never reused or covered commands). Each
command's limit is its configured `expected_minutes` x3, otherwise `--timeout-minutes` (default 60, at most
1440); a timed-out command's process tree is killed and it fails with `timed_out: true`. It writes
`evidence/NNN-content.json`, per-command results with scrubbed output tails under `evidence/NNN-run/` (the last
64 KiB per stream plus the SHA-256 of the raw output) and schema 3 `evidence/NNN-verification.json`, then runs
`verify check` on it. A stream that still looks machine-local after scrubbing is withheld (its file holds only
`<withheld: leak check>` and its entry `withheld: true`); the exit status is still recorded. On Windows any drive
path left after scrubbing withholds the whole stream, so more output may be withheld than expected (fail-closed;
a live pilot must show how often). Scrubbing also replaces the user name as a whole word (on hosted GitHub
runners every word `runner` becomes `<user>`) and redacts the value (6 or more characters) of any environment
variable whose name contains KEY, TOKEN, SECRET or PASSWORD wherever it appears; both are fail-safe but can make
output harder to read. Evidence records the shell only by label (`pwsh`, `powershell.exe`,
`bash.exe` or `sh` for the Linux `/bin/sh`, which is resolved through symbolic links). Independently of the tail and
its withholding, each command's output is streamed through a structured digest
(`tools/workflow/output-diagnostics.mjs`): every line is scrubbed, and only validated facts are kept in the
per-command result's `diagnostics` field, `{schema: 1, formats, counts: {tests, passed, failed, cancelled, skipped,
todo} | null, duration_ms, summaries, summaries_truncated, failures: [{format, category, location, frame}] (at most
50), failures_truncated, lines_skipped}`. Counts and the duration are summed over complete summary blocks (a node `ℹ`
or TAP `#` summary line counts only at the start of a line, so indented copies inside failure details are ignored); at
most 1000 blocks are kept per command, the sums cover the kept blocks only, and `summaries_truncated` reports the
rest. `counts` is null when no complete summary block was seen. `results[].counts` in the evidence copies `counts`
(null without a digest, for example a command resumed from an older run). The printed `commands[]` entries carry
`diagnostics` (`counts`, `duration_ms`, `failures`) for the commands this call executed; it is null for joined, reused
and already-verified results, whose digests stay in the per-command entries of the run that executed them. `category`
is one of `assertion`, `timeout`, `cancelled`, `uncaught-exception`, `unhandled-rejection`, `hook`, `subtests`,
`error` and `unknown`. `location` and `frame` (the first stack frame inside the repository) are `{file, line, column}`
only when the path is repository-relative (after removing a leading `<repo>`), matches a plain path pattern without
`..` and is at most 200 characters, is a regular file inside the repository, and fails no leak check; otherwise null.
Test titles, messages, stack text, actual and expected values, absolute paths, environment values and any other free
text are never stored, so a withheld stream still yields counts and failure locations. Built-in extractors:
`node-test` (spec reporter), `tap`, `pytest` (failing files only, no line) and `junit-summary` (Maven Surefire and
Gradle totals, counts only); another build system is supported by adding an extractor to `DEFAULT_EXTRACTORS`; the
extractor contract (state, `blocks`, `failures` with `frames`, and the optional `extra` counters) is documented in the
header of `tools/workflow/output-diagnostics.mjs`. The digest is advisory: it never decides a verdict or an exit code.

Its JSON (`kordrun-verification-run`) has `configured`, `status`, `evidence_path`, `evidence_sha256`, `check`
(`status`, `verdict`, `device_status`, `route_summary`, `pending`), `commands` (`command_id`, `action`,
`outcome`, `duration_ms`, `stdout_path`, `stderr_path`), `abandoned_runs` and `warnings`. Read the fields, not
the exit code alone. `status` is `recorded`; `resumed` (an interrupted run on the same fingerprint,
configuration record, decisions, context, shell, platform and prior runs only the remaining commands; other
interrupted run directories are left untouched; `abandoned_runs` lists only the runs this call abandoned, and
earlier ones stay discoverable on disk; an abandoned run is never resumed or checked for a live process again); `already-verified` (current
passed evidence for the same snapshot and inputs, nothing runs, also with `--rerun`); or `changed-during-run`
(content changed while it ran: `evidence/NNN-after-content.json` is written, the evidence never passes, exit 1).
Exit 0 means current and passed (as `verify check`), 1 not passed, 2 invalid input (version 1 is `usage.v2-only`
and keeps `verify select` and `verify check`), 3 a precondition: `config-changed-unresolved` (run `resume`),
`failed-evidence-exists` (failed evidence for the same snapshot and inputs; fix the cause or pass `--rerun --reason <text>`) or
`shell-unavailable` (pwsh or powershell.exe; /bin/sh or Git Bash outside System32; nothing ran) or
`run-in-progress` (`state.json` of an unfinished run records an owner or a child process that is still alive,
including an owner that is publishing its evidence, or another call or a writer dispatch record holds the admission lock; nothing ran; retry
after it ends) or `run-status-unknown` (Windows only: the process listing needed to tell whether that
command is still running failed, so it is not provably stopped; details `run_dir`, `command_id`, `runner_alive`,
`command_status: "unknown"`; nothing ran). The listing is Windows PowerShell's `Get-CimInstance Win32_Process`;
while it keeps failing, every verify run for that task stays refused, including calls with other inputs (the check
comes before interrupted runs are abandoned). There is no override: recovery is to restore that process listing
(for example a policy that blocks Windows PowerShell or CIM), after making sure the recorded command has ended.
Admission is serialized per task: an exclusively created `evidence/verify-run.lock` (holder PID, token and
acquisition time) covers the completed-evidence recheck, the active-run and run-status checks, the scan of
interrupted runs and the claim of a new or resumed run, and is removed before the first command starts; commands
never run under it. After the last command the owner keeps its claim in `state.json` (`active.phase: "publishing"`),
takes the lock again (waiting as long as a live admission holds it, which ends at the latest when that lock is
older than 10 minutes and is recovered as stale), writes `NNN-verification.json`, clears the claim
and releases the lock, so a call admitted meanwhile gets `run-in-progress` or `already-verified`. On Windows only, a
lock file that is busy when the owner tries to create it (EPERM, EACCES or EBUSY) is polled for up to 60 s; after that,
and at once on other platforms, the owner fails with that error and no evidence is written, keeping its claim; once it
has exited, a retry resumes the run, executes nothing and publishes. An owner that died before publishing is recovered
the same way. A call that finds a live holder polls for up to 60 s and then exits 3 `run-in-progress` with
details `admission: true`, `holder_pid` and `waited_ms`, writing nothing. A lock whose holder has ended (or that is
our own PID's, older than 10 minutes, or empty or unreadable for 5 s) is recovered: recoverers are serialized by an
exclusively created `evidence/verify-run.lock.break`; under it the lock is read again and set aside and removed only
when it is still the lock judged stale (same token), and acquisition is then retried by exclusive creation. A break
file left by an ended recoverer is removed by the same rule (30 s age limit). Known limit: two calls that judge the
same leftover break file stale at the same moment can both proceed; that needs a recoverer that died inside its few
file operations plus concurrent calls. As a defensive check against that limit, verify run confirms the lock is still
its own before its claim, and the runtime recorder, which takes the same lock for a writer dispatch, confirms it
immediately before writing the records; otherwise the recorder refuses with `verify-run-admission:` and writes
nothing. Shell lookup searches only absolute
PATH entries, and on Windows skips a bash.exe in System32 or WindowsApps also when it is reached through a link or
junction from another PATH directory. When the runtime receives SIGINT, SIGTERM or SIGHUP, or exits, it kills the running
command's process tree; a hard kill (SIGKILL, or closing the console on Windows) bypasses that and can leave the
command running as an orphan until it ends, which the `run-in-progress` check guards against (it checks the
recorded runner and command PIDs; on Linux the command's process group, on Windows the processes the dead shell
started directly, found by a process listing; if that listing fails the result is `run-status-unknown`). A signal
received while a command runs kills its tree and ends the runtime with 128 + the signal number (SIGINT 130, SIGTERM
143, SIGHUP 129, SIGBREAK 149 on Windows), with no JSON output and no evidence file; a retry with the same inputs
resumes the run. It executes only
argv from the committed, unmodified kordrun.config.json (version 2). An unconfigured task gets `configured: false`
and nothing runs (project guidance applies).

Device acceptance takes two steps: run once, perform the device runs on that evidence's content fingerprint,
then run again with `--prior <first evidence> --annotations <file>` holding the device section (and, when needed,
`review_only_results`, `manual` and `additional_checks`, each in the evidence shape). Pass the same `--context
<file>` with the runner-reported tool versions on both calls: without recorded tool versions automatic reuse is
impossible (`tools-unrecorded`) and the second call runs every command again. With it the route reuses every
command, nothing executes, and the new evidence carries the device section. `verify select`, a shell call per
line and `verify check` remain the manual path. See the test skill for details.

Approval boundary: `verify run` is one coordinator tool call. The commands it executes inside that call are
not checked one by one against Claude permission rules; the boundary is that call plus the committed version
2 argv. A broad allow rule for `node` or `plugin-runtime.mjs` therefore lets `verify run` run without a fresh
prompt. Kordrun adds no such permission rule.

Coordination (issue #22; fixture-tested only; no live Dayflow or Claude acceptance). Only the coordinator calls
`verify run`; workers run the focused command named in their brief or `verify focused`.
- Focused set by impact as well as behavior: for each changed or added file, search the test tree for
  references by path or basename and include the referencing tests that check structure (invariants;
  identity, hash or version pins; closed file, import or package lists; packaging and inclusion rules;
  compatibility). For an added file, also include the tests that enumerate its directory or package.
  Each writer searches and reports impact hits. When writers identify the same check on the same stable
  inputs, the coordinator assigns one runner. Cite the result in each affected handoff or mark the check
  outstanding with its owner. Before authorizing broad verification, the coordinator confirms coverage
  and resolves outstanding focused checks. Reviewers independently check the selection and results.
  Focused results never satisfy the full verification gate.
- Request key: a hash of the decisions (reason and rationale text ignored), fingerprint, configuration, shell
  label, platform, prior, context, annotations and command argv (so `--arg` changes it). `--timeout-minutes` is
  excluded, so a joiner inherits the owner's outcome. `already-verified` compares keys.
- `--wait-minutes <n>` (0 to 1440, default 0). A call with the same key as the active run joins it and returns
  `status: "joined"` with the owner's evidence and exit code (a join file under `NNN-run/joins/`; joins of dead
  callers are marked abandoned). Joining needs `--wait-minutes` above 0: at 0 an identical request is refused too.
  A different key waits for the run to end and queues; at 0 it is refused at once
  with `run-in-progress` (details `request_key`, `same_request`, `waited_ms`). Do not retry-poll after it. A long
  wait is still bounded by the Bash tool timeout.
- `--rerun` requires `--reason` (1 to 500 characters) and `--reason` requires `--rerun`; either alone is exit 2.
  The reason is recorded in `NNN-coordination.json` with a rerun code (`explicit`, `previous-invalidated`,
  `inputs-changed`, `previous-interrupted`, `request-changed`). A second explicit rerun of the same key after a
  failed one is refused `rerun-without-new-evidence`: record a checkpoint instead.
- Early stop: after each command but the last the runtime takes a manifest; if it changed, the run stops, the
  evidence covers only the commands that ran, and the coordination file records the invalidation and
  `stopped_before`.
- `writer-dispatch-active` (exit 3) refuses a run while a writer dispatch (ownership not exactly `READ ONLY`) is
  unfinished; details list `dispatch_ids` and the recovery (finish, cancel or fail them in the records). It is
  checked after `already-verified`; if the task records cannot be read it refuses (fails closed). At publication
  the recheck only sets `writer_dispatch_during_run` in the coordination file and does not fail the evidence.
  The recorder refuses a writer dispatch while a run is active, and holds the same admission lock
  (`evidence/verify-run.lock`) while it records one, so a writer and a run are never admitted together; a run
  in admission makes it refuse with `verify-run-admission:` (AUDIT.md, Verification coordination). Such a
  record creates the task's `evidence/` directory, which holds the lock, when it does not exist yet.
- Commands with an `exclusive_group` run under a per-worktree lock in the git directory
  (`kordrun/resource-locks`), held only while a command of that group runs. A call that cannot get it within
  `--wait-minutes` is refused `resource-busy`; the completed prefix stays resumable. The lock records the running command's child PID and start
  time and is judged stale only when the runner and that command's process tree have ended (an unknown status is
  not stale). Recovery of a stale lock (F001/RF1) never moves or removes a lock other than the one judged stale, so
  a live lock is never exposed as free and at most one live owner exists: recoverers of one lock instance take
  exclusively created guard files next to it (`<group>.lock.break-*`, a new one when an earlier recoverer died
  holding its guard), and under the guard the lock is read again and removed only while it still carries the
  judged token (or, for content that is not a lock, unchanged for 5 s, the same file identity). A lock whose file
  identity cannot be checked is never judged. A new lock counts as held only after the same check, and leftover
  guard files are removed once a lock is held. A call that finds a recovery in progress waits for it up to 5 s,
  also with `--wait-minutes 0`; if that recovery still blocks the check of its new lock at the limit, the call is
  refused `resource-busy` with `holder_pid: null` and leaves its own unconfirmed lock file, which names the
  calling process and is recovered once that process has ended. A holder or guard from another host
  or platform, or a reused PID, cannot be judged and fails closed (`resource-busy`): remove
  `<git-dir>/kordrun/resource-locks/<group>.lock` (and its `.break-*` files) by hand only after confirming its
  holder ended. Theoretical limit: on a file system without file creation times, an inode number reused while an
  earlier guard chain of the same file identity is only partly deleted could let two recoverers hold guards at
  once. On a file system without hard links, a recoverer killed while creating its guard can leave an
  unreadable guard that needs the same manual removal. The lock is per
  worktree, not machine-wide: two worktrees can still collide on a shared device, adb or port.
- An interrupted run resumes by request key (reason text does not matter), so a reworded retry runs only the
  remaining commands.
- Files: `evidence/requests/NNNNNN.json` logs every configured call (also joins, refusals and focused calls);
  `evidence/NNN-coordination.json` holds waits, reruns and invalidation.
- `runtime verify focused <task-dir> --command <id> [--arg <a>]... --shell powershell|posix [--wait-minutes <n>]`
  runs one configured command under the same group lock for a worker: it returns scrubbed output tails, writes
  only a request entry, never evidence, and never satisfies a gate. `--arg` needs `extra_args` on the command
  (otherwise exit 2). `runtime verify stats <task-dir>` is read-only and prints counts (executions, duplicates,
  joins, queue and wait times, reruns, refusals, repair rounds, outstanding review areas).
- Protocol, not enforced: the coordinator makes no repository edits while a run is active, and reviewers and
  drafters stay read only during that window.

For CI, `runtime ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes 30 (max 120)]
[--interval-seconds 60 (15 to 3600)] [--settle-minutes 5] [--once]` polls the exact head (`--head`, otherwise
local HEAD) with read-only `gh` calls from a closed list, saves changed observations under
`evidence/ci/NNN/poll-KKK/` (an unchanged poll is noted as `same_as`; `wait.json` is written last), and evaluates
them with `ci-readiness`. The gates file is the bundle without its observation sources: `schema_version`,
`decisions`, `exclusions`, `manual_acceptance`, `carried_gates`, `verification` and an optional `note`.
Intermediate polls skip the verification check, so their recorded decision carries the pending reason
`verification-not-checked` (never ready, never an invalid verification claim; `ci_state` is unchanged) and the
output has `verification_checked: false`; when CI is terminal, or with `--once`, a fresh head recheck and a
full evaluation check it and decide. Outcomes: `ci-terminal` (ready only when the decision
is ready), `head-drift` (the PR head, local head or base moved, including on the recheck), `pr-state` (the PR is
not open), `ci-failed`, `unverified` (missing checks or runs past the settle time, or other unverifiable CI),
`timeout`, `observation-failed` (three failed PR or run reads in a row), `local-commit` (no `gh` calls),
`invalid-bundle` and `precondition`; with `--once` an unfinished CI is `pending` and a failed PR or run read is `observation-failed`. The JSON (`kordrun-ci-wait`)
has `outcome`, `decision`, `ci_state`, `ready`, `ready_observed_at`, `intended_head`, `pr_url`, `evidence_dir`,
`bundle_path`, `readiness_path`, `wait_path`, `polls`, `written_polls`, `elapsed_ms`, `reasons`, `run_links`,
`next_action` and `verification_checked` (plus `code`, `message` and `details` for a `precondition` outcome).
Exit 0 means ready (at `ready_observed_at`), 1 not ready, 2 invalid gates or bundle, 3 a
precondition: `config-changed-unresolved`, `head-unavailable` (pass `--head`), `base-branch-unknown`,
`gh-parameter-invalid` (the repository slug or base branch fails the closed `gh` parameter checks, for example a
`.` or `..` segment; checked before polling, and `wait.json` is written if an evidence directory was allocated) or
`gh-unavailable`. It never writes records, marks a PR ready or merges, and supports unconfigured tasks. It saves
`gh` output unscrubbed, as the manual ci-skill protocol did; check-run text can contain runner paths.

Record the CI-wait `progress` start with its own record call before launching, start the wait with the Bash
tool in the background and yield. Make no commits or pushes while a wait runs. If no completion notice arrives,
check once or read `wait.json` on resume; never loop in turns. Record the wait end in the post-wait batch. A
ready result holds only at its `ready_observed_at`: immediately before `gh pr ready` run `ci wait ... --once`
(exactly one full evaluation including the head recheck) and mark ready only when it reports `ready: true`. The
manual ci-skill steps remain the fallback. Both commands are fixture-tested only.

### Progress

`runtime progress <task-dir>` is a read-only live view (`--record` appends `progress-state` records under the task
lock; exit 1 is `probable-stall`). Record `progress` events through `runtime record` only at phase changes and when
a command, device, agent, user, CI or usage-limit wait starts or ends, with `ref` a command ID or head SHA. Declare a
usage-limit pause when it begins or, if noticed later, with `declared_after_fact` and `started_at`. A `probable-stall`
is advice: Kordrun never stops, signals or starts a process. Stop work in your own shell and continue with
`runtime resume <task-dir>`. Tasks with progress records need the minimum runtime named in the user workflows guide;
older runtimes cannot read them. The same applies once a task has route or batch records or schema 3
verification evidence. See AUDIT.md for the record rules.

## Audit and scheduling

Read AUDIT.md for record schemas. The coordinator is the sole audit writer. Use runtime record (with --adopt-legacy on the first record to preserve the handwritten launcher status of an unconfigured bootstrap task; configured tasks start with generated views) for
machine-timestamped dispatch, result, checkpoint, route and delivery events. Events that are ready together
go in one batch input (`{"type": "batch", "batch_id": "B001", "events": [...]}`, sequential IDs, 1 to 50
events): each event still becomes its own numbered, hashed record, all are validated before anything is
written, and retrying the same input is safe. A dispatch and its result never share a batch (record the
dispatch before the Agent call). If another Kordrun command holds the task lock, `record` exits 3 `task-locked`
with nothing written; retry when it finishes. Save each exact initial/resumed
brief and actual report once; link rather than duplicate. Keep original prompts, numbered plan
revisions, actual questions/options/answers, decisions, findings and verification under docs/tasks/.
Record user decisions separately from agent choices. Never infer consent from silence. Redact secrets
with a reason. No hidden chain-of-thought, fabricated calls, effective profiles, timing or tokens.

Resume actual same-task worker IDs; a new agent with the same role name is not reuse. Use named
kordrun agents dispatched through Dispatch profiles. Observe runtime settings separately from requested
ones. Keep critic and reviewer independent. If an API cannot resume or parallelize, record the
fallback; a profile that cannot be honored blocks the role. Preserve the gates. Three active agents maximum, two implementers maximum.
Every handoff identifies task/plan, changed facts/files, ownership, acceptance, evidence, blockers
and join condition. Do not resend unchanged background or reload unrelated specifications.
For a same-worker resume, identify the prior assignment and result, state what changed since then
and link the complete evidence. Name the current scope, open findings and checks still due.
On recovery or if worker identity, scope, findings, content (including Git entry types and modes),
configuration, tools, platform or permissions change or are uncertain, reassess the affected work
from current evidence. Supply a self-contained brief when context is missing. Keep the full review
scope and access to source material. Only the normal verification rules can authorize reuse.

## Routes: lightweight by default, full on request or escalation

`/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` use the lightweight route by default. The full
route is used only when the request contains `--full` (for example `/kordrun:task --full ...`; the flag
stays verbatim in the saved prompt) or explicitly asks for the full workflow, or by escalation. Record the
route before the first dispatch of each scope (the task, then each follow-up), in the same batch as the
first checkpoint and dispatch where possible:

```json
{ "type": "route", "scope": null, "route": "lightweight", "source": "default", "triggers": [], "reason": null,
  "evidence_path": "prompts/001.md", "quote": null }
```

- `lightweight` / `default` cites a task prompt (any `prompts/NNN.md` saved by the runtime, initial or resumed;
  each is legitimate evidence), or in a follow-up its own `follow-ups/Fnnn/prompt.md`.
- `full` / `user-opt-in` cites the prompt (or a Q/A file) and quotes the user's words verbatim (at most 200
  characters), for example `--full`.
- `full` / `escalation` names one or more trigger codes and a reason, citing the plan, review or Q/A file that
  shows the trigger. The only valid second route in a scope is this escalation from lightweight; there is no
  way back to lightweight.

Escalate when one of these applies (the coordinator decides; the recorder checks the code, the reason and
the transition):

| Code | When |
| --- | --- |
| `scope-breadth` | The work needs more than one implementer slice or a parallel test-writer slice |
| `ambiguity` | An unresolved material question changes interfaces or acceptance, or two or more viable designs exist |
| `risk-audit`, `risk-gate`, `risk-security`, `risk-config-contract`, `risk-public-interface` | The change touches audit records, a delivery or verification gate, security, the configuration contract or a public interface |
| `repair-exhausted` | Two repair rounds were used (checked against `repair-round` records when the scope has any; otherwise asserted by the coordinator) |
| `reviewer-escalation` | The reviewer reports a design-level blocker |

The recorder enforces the route when a dispatch is recorded (new, resume and replacement alike), using the
task's workflow passed by `runtime record`. Replaying history never enforces, so older records stay readable.

| Latest route in the scope | Feature task | Bug task |
| --- | --- | --- |
| lightweight | `kordrun:implementer` (one worker identity) and `kordrun:code-reviewer` only | `kordrun:bug-investigator`, `kordrun:test-writer` (one identity, for the regression), `kordrun:implementer` (one identity) and `kordrun:code-reviewer` only |
| full | Unrestricted (the usual caps apply) | Unrestricted |
| none, and the task has no route records | Unrestricted (legacy) | Unrestricted |
| none, in a follow-up of a task that has route records | Every dispatch refused: "record the follow-up route first" | Same |

A refused dispatch reads `route lightweight: record an escalation to full before dispatching <role>`;
record the escalation, then the dispatch. A task without a `workflow` in task.json is unrestricted. Known
limit: the task-level route is required by this protocol only; a task with no route record at all stays
unrestricted because it cannot be told apart from a legacy task.

### Lightweight feature workflow

1. Record the route (`lightweight` / `default`) with a checkpoint and the implementer dispatch in one batch.
2. One implementer makes the change and writes focused tests and the affected docs within its ownership,
   and runs a focused set chosen by impact as well as behavior (see Coordination above). Its brief carries
   goal, exclusions, acceptance criteria and checks; there is no planner or critic.
   Routine tests stay with the implementer: a lightweight feature never dispatches a test writer (the
   recorder refuses it).
3. Writers finish first; confirm that their focused sets cover the reported impact hits. Freeze non-audit
   writes, capture the manifest and run the checks (`verify run` for a version 2 configuration, project
   guidance otherwise; only the coordinator runs it, with no repository edits while it is active). Give the actual results to an independent code reviewer, who also checks the tests and
   docs and reports per requested review area.
4. Consolidate the findings by owner into one `repair-round` record and resume only the owners; the same
   implementer fixes, then the round's independent reviewer re-reviews the targeted areas. At most two repair
   rounds; a third needs a recorded user authorization, otherwise checkpoint. Outstanding review areas block
   `ready`.
5. Escalate to full (trigger code and reason) as soon as a trigger applies, then continue with the full
   workflow from the matching step. Delivery, required CI, pending manual acceptance and the final outcome
   are unchanged.

## Full feature workflow

Used after `--full`, an explicit request for the full workflow, or an escalation.

1. Planner drafts goal, exclusions, acceptance criteria, code map, ownership and checks.
2. Ask one compact batch of material questions; record actual answers. Continue independent work.
3. Finalize by reference if nothing material changed; otherwise resume the same planner.
4. Independent critic reviews once. Accept/reject/defer each finding with reasons and evidence.
   Resume planner for material corrections; targeted critic follow-up only for disputed blockers.
5. Implementer and test writer overlap only with disjoint ownership and settled interfaces.
   Writers run only focused commands (`verify focused` or the command in their brief), chosen by impact as
   well as behavior (see Coordination above) and reported with their impact hits, never the full suite or
   `verify run`. Join, then finish integrated test coverage; writers finish before formal verification.
6. Confirm that the writers' focused sets cover their reported impact hits, then freeze non-audit writes;
   capture runtime fingerprint --manifest. The coordinator alone calls `verify run`
   and makes no repository edits while it is active; the independent code reviewer (with requested
   `review_areas`) and the documentation drafter are read only during that window. Join before any fixes.
   Give actual test results to the reviewer before closing its gate.
7. Consolidate findings by owner into a `repair-round` record; resume only those owners and the round's
   independent reviewer for targeted re-review. At most two repair rounds; round 3 only with a recorded
   user authorization, otherwise a checkpoint, not a replacement agent to reset the limit. Record
   `review_coverage` in each review result; outstanding areas block `ready` of their delivery (the PR), also
   across follow-ups and new commits, until a later review reports them `covered` (AUDIT.md).
8. Apply consolidated exact reviewed prose changes. Substantive documentation/instruction changes
   return through affected verification/review. Inspect the final diff and reconcile all open items.
9. Use commit and CI guidance. Wait for every worker. Never merge automatically.

### Dedicated test writer

When a test writer is needed (a full-route slice, or a bug's failing regression), give it one compact
handoff with exactly four headed parts: Changed behavior, Relevant files, Existing coverage and Scoped test
command. Do not resend unrelated background. The recorder does not check the four parts; they are protocol.

- Profile: Sonnet at medium effort (the shared default in `config-defaults.v1.json` and the installed
  definition) unless the project's `agents.profiles.test-writer` or a task override (`runtime override`,
  for example `/agents/profiles/test-writer/effort`) sets another value for harder work; the Dayflow example
  configuration keeps `effort: high` this way. dispatch-profile
  sends the resolved values.
- Repairs go back to the same test-writer worker: run dispatch-profile for that worker ID and take its
  `resume` (or `replacement-required`) decision; a new identity does not reset the repair-round limit.
- Bugs keep failing-first regression coverage where practical, or a recorded reason why it is impractical.
- Before any check-running dispatch (a test writer or another worker designated as check runner), reuse
  existing verification evidence for the same snapshot: with a version 2 configuration run `verify run`,
  which returns `already-verified` without executing anything when current evidence covers the fingerprint;
  otherwise run `runtime fingerprint --compare <saved-manifest.json>` and inspect the delta. Never ask a worker to repeat
  a check that already passed on the same snapshot. The test writer runs only the scoped command from its
  handoff (or `verify focused`), never `verify run`.

## Bug workflow

First use the bug investigator to reproduce and identify root cause with concrete evidence.
Prefer an independent test writer's failing regression before planning the fix (compact handoff and
same-worker repairs as in Dedicated test writer). Record an explicit
reason if a regression test is impractical. Symptoms or a hypothesis do not establish root cause.
If unconfirmed, stop with diagnosis evidence and the missing information. Do not speculate a fix.
Then write a short fix plan tied to the cause; no routine feature planner/critic cycle. Use independent
implementation, testing, review and documentation with the same audit and scheduling rules above.
A substantial architectural redesign requires an explicit scope decision before proceeding.

On the lightweight route (the default) the bug workflow keeps this order with at most one worker identity
per writing role: the bug investigator, one test writer for the failing regression (or a recorded reason
why it is impractical), one implementer, who also updates the affected docs, and an independent code reviewer.
A planner, plan critic or docs updater needs an escalation to full (or `--full`).

## Follow-up workflow

For bounded corrections to an existing task, read FOLLOW_UP.md. Continue the same conversation and
actual worker IDs when available, preserve the original audit, and record a numbered follow-up.
Use a short coordinator plan with conditional diagnosis/planning, targeted independent review and
valid scoped checks. A reconstructed session records replacement agents and unavailable context.
Each follow-up records its own route before its first dispatch (lightweight by default, citing the
follow-up prompt; `--full` or an escalation for full); the task's workflow applies.

## Verification and delivery

Use the current repository's tests/build/CI and design guidance. UI changes require the affected
visual/device/browser acceptance; unit tests do not establish usability. Capture command, cwd,
environment, before/after content manifest, exit status, coverage and limitations. Failed/no-tests-found
or unavailable required checks are never PASS. One justified scoped or full route per stable snapshot.
Reuse checks only after inspecting manifest delta and environment; instruction/config changes are
not automatically prose-only. No second full suite just for stage transitions or audit closure. A rerun of
unchanged inputs needs `--rerun --reason`, and the reason is recorded in the coordination file.

An explicit request to run /kordrun:task, /kordrun:bug or /kordrun:follow-up (direct or routed from pasted text)
authorizes verified branch commit, push and PR
unless the user narrows delivery. A standalone coding request does not. Local checks precede commit;
remote CI follows push. Never weaken project gates, change Git identity, force-push or bypass hooks.
Keep pending manual acceptance visible; it blocks readiness. Missing token observations do not erase
verification gates. Report their coverage limits and export runtime report before delivery.


Projects still enabling legacy agent-audit.mjs hooks (including Dayflow) keep their existing workflow
until explicit migration. Kordrun refuses new task entry/binding there and suppresses its own hook
capture, preventing duplicate events. User-level discovery does not automatically migrate a project.

## Final output preservation

Before a completed, blocked or cancelled response, follow [OUTCOMES.md](OUTCOMES.md): save and
record the exact numbered final outcome report, then link it in the user-facing response. Include
changes, actual verification, review dispositions, limitations and next steps. The commit gate requires
this artifact; final publication observations remain distinct from the committed snapshot. Do not
replace original outputs with later summaries or claim automatic full-conversation capture.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

With config version 3 `audit.storage` central, `runtime start` and `runtime resume` add `audit: {storage, audit_id,
audit_dir, scratch_dir}` and `audit_sync`. Keep using `<tasks.root>/<task-id>` as the task handle; write task files under
the absolute `audit_dir` and scratch under `scratch_dir` (prepare creates nothing in the checkout). Use `runtime sync`,
`runtime sync status`, `runtime sync verify` and `runtime summary` to upload and check; commands work offline and sync
later. The generated views are captured as they were at sync time; records are authoritative.
<!-- /kordrun:central-audit -->
