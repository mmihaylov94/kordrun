# User-level Claude workflows

Kordrun supplies `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` through a personal Claude Code plugin.
The source is in `plugin/`; the installed snapshot includes shared tools. Projects keep their own
instructions, checks and task records. The inactive Dayflow templates remain provenance/reference.

## Install locally

Requires Node 22+, Git and a native Claude Code version supporting skills-directory plugins and
exec-form hooks. Verified discovery uses Claude Code 2.1.334. No npm account or publication is needed.

From the Kordrun checkout:

```sh
npm run check
npm run plugin:build
npm run plugin:install
```

Installation creates `~/.claude/skills/kordrun/` (or `CLAUDE_CONFIG_DIR/skills/kordrun`). An explicit
`npm run plugin:install -- --config-home <absolute-directory>` selects a custom Claude directory.
It preserves unrelated files and settings; no global permissions, telemetry or memory setting changes.
A matching installed artifact is an idempotent no-op. A foreign, edited or different version is
refused without overwrite. Automatic upgrades/rollback remain later packaging work.

Start a fresh Claude Code conversation in the terminal or VS Code, or use `/reload-plugins` to refresh
plugin discovery. New tasks use a fresh conversation; follow-ups retain/resume the original one. Check `claude plugin list --json` and
`claude plugin details kordrun@skills-dir`. All three entrypoints should be listed. Local installations
are per computer/user; the Linux VM needs its own installation. Cloud sessions do not use this folder.

To stop loading it, use `claude plugin disable kordrun@skills-dir`. Keep its source and task records.

## Run and resume

Paste the command and the full request together as **one message**, in the CLI or VS Code:

```text
/kordrun:task
Implement the requested feature. Include requirements and acceptance criteria here.
```

Claude may load the skill itself when the pasted command reaches it as ordinary text. No separate
command submission, second prompt or nested session is needed. The workflow still requires an
explicit request to run it; merely mentioning it or asking an ordinary coding question does not
start the full workflow. A new task needs a fresh conversation, but loading the skill for that same
request does not require clearing it again.

To continue an existing task with new instructions, paste this whole block in one message:

```text
/kordrun:follow-up docs/tasks/<existing-task>
Address these review findings on the recorded branch and update its existing PR: ...
```

Use the same original Claude conversation, or resume it if closed. Do not /clear for a follow-up.
Actual original agents are resumed when available, with compact handoffs and parallel independent
steps. A fresh-session fallback reconstructs context and records replacement agents explicitly.
The shorter flow uses a coordinator plan, relevant tests and independent review, plus unchanged
commit/current-head CI gates. It does not routinely repeat the planner/critic cycle.

The follow-up is appended under `<task-dir>/follow-ups/F001/` (`docs/tasks/<task-id>`, or
`<tasks.root>/<task-id>` when the project configures it); parent worker records remain
continuous. Cumulative metrics stay at the parent; optional round metrics are explicitly provisional
observed windows, not exact per-round attribution. See [follow-up protocol](../plugin/docs/FOLLOW_UP.md).
The task path can be omitted only when the current session identifies exactly one task. Merged work
needs a new linked task/branch/PR. The original prompt, task identity and earlier evidence are preserved.
Other supported forms:

```text
/kordrun:task Implement the configuration loader and validator described in the approved contract.
/kordrun:bug <reproduction steps and expected behavior>
/kordrun:task --branch feat/existing <new task on that branch>
/kordrun:task docs/tasks/<existing-feature-task>
```

The skill reads the current project's instructions and the installed shared protocol. It prepares
the ignored scratch directory (the configured one, or `.kordrun/`), starts a new branch unless one is explicitly supplied, and binds the actual
Claude session before delegation. A skill cannot erase conversation history; new unrelated tasks need a fresh conversation or /clear.
An existing record resumes its recorded workflow and branch. Unrelated work is never stashed/reset.

An explicit full workflow invocation authorizes its verified branch commit, push and PR unless the
request narrows delivery. All applicable current-head CI and manual gates govern readiness. Never
merge automatically. Default tool permissions still apply.

## Configured and unconfigured projects

- Without `kordrun.config.json`: fixed defaults `origin`, its advertised default branch, `docs/tasks/`,
  `feat/` and `bug/`. Existing tasks resume unchanged and report "configuration not recorded".
- With a valid `kordrun.config.json` at the repository root, `prepare`, `start`, `resume`, `bind`,
  `record`, `report` and `fingerprint` use it ([CONFIG_LOADER.md](CONFIG_LOADER.md); the loader is in
  the installed artifact). Enforced: `repository.remote`, `default_branch`, `protected_branches`,
  `tasks.new_task.base`, `tasks.branch_prefixes`, `tasks.root` (tasks live at `<tasks.root>/<task-id>`;
  fingerprint excludes exactly that) and `tasks.scratch_dir`. An invalid file stops the command with
  diagnostics; there is no fallback to bootstrap defaults. `prepare`, `start`, `resume` and
  `bind`, and `record` for a configured task, also require the file to be committed and unmodified;
  the read-only `report` and `fingerprint` do not.
- `start` validates the configuration of the selected base/branch in a temporary detached worktree
  outside the repository before switching (a full checkout that runs the repository's post-checkout
  hook and filters; a failure there refuses start with nothing checked out). The worktree is removed
  by this run alone, never through a link and with no `git worktree prune`; if its cleanup fails or
  cannot be checked, start fails before the switch and prints the exact paths and scoped recovery
  commands. It also refuses a base
  that adds or removes the file, or whose enforced settings or `project.id` differ from the checkout's,
  even if its file is valid. A failure after the real switch writes no task files, rewinds nothing and
  prints the exact state and manual commands.
- Each configured task keeps raw launch arguments and immutable `config-resolution` records. `resume`
  re-resolves on every call and appends only when the project file or shared label changed; it stops on
  invalid or missing configuration, uncommitted file edits, identity conflicts, an edited `task.json`
  and an unsupported root move. A historical task adopts configuration at its first resume in a
  configured repository, with no backfill.
- Consumed after startup: for a configured task the test skill (`runtime verify context|select|check`)
  selects and renders the configured commands, verification rules, manual acceptance and docs as one
  line per shell-tool call, and `verify check` validates the immutable `evidence/NNN-verification.json`
  (current or stale; verdict passed, failed, incomplete or review-only; content-delta reuse). A
  review-only verdict means no command ran and is never "verification passed". The commit skill uses
  `runtime delivery-context` (configured remote, default and protected branches, prefixes, repository
  slug and push/PR argv; a remote URL that does not name the configured slug stops delivery). The CI
  skill uses `runtime ci-readiness` over saved GitHub observations: all applicable checks on the exact
  head of an open PR, required set from rulesets and legacy protection, drift warnings, verification
  evidence, manual acceptance and earlier tasks' open items. Exit 3 means a precondition (run
  `resume`, or fetch the head). Capture `gh` output and manifests through the Bash tool or PowerShell 7
  (Windows PowerShell 5.1 redirection writes UTF-16). If the task edits `kordrun.config.json`, commit
  that change first so verification runs on the committed configuration. Unconfigured tasks use
  project guidance; `ci-readiness` also works for them.
- Agent profiles (configured tasks): before every `kordrun:` dispatch the coordinator runs
  `runtime dispatch-profile`, records the dispatch with its `profile_evidence`, and only then calls
  Agent or SendMessage. The configured model alias and effort are sent as Agent parameters. `max_turns`
  cannot be sent, so the installed definition's `maxTurns` applies when it is no higher than the
  configured cap (lower is a warning with the cap in effect recorded). A role is blocked when its
  configured model is a full ID or `inherit` that the installed definition does not declare exactly,
  or when the installed cap is higher than the configured one or cannot be read. A blocked role gets no
  dispatch and no record; a gate that needs it cannot pass. Remedy: change the committed
  configuration (for example set a sendable alias or a cap at or above the installed one) and
  `resume`, or install an updated plugin. Start and resume do not stop for a blocked role; they list
  it for clarification. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60)
  would be blocked, and the example file is unchanged. A changed model alias, effort, definition-supplied
  model or installed cap on a worker that would be resumed causes an automatic replacement with the
  generated reason. A worker whose last fresh dispatch has no `profile_evidence` (recorded before this
  change or before configuration was adopted) is also replaced once; expect that cost in in-flight
  configured tasks and older follow-ups. Environment overrides (`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`,
  `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL`) produce warnings only.
- Turn limit: in two live samples one turn was one model request. At the cap the Agent returns a
  partial result through its completion notification; no hook carries a turn count or stop reason, so
  record outcome `partial` and continue by resume. The cap applies per run: a resumed run and an
  automatic continuation were not refused by the earlier count. Whether a resumed run gets a full fresh
  budget was not exercised. That the Agent `model` parameter overrides a definition for kordrun agents
  is documented, not live-observed; whether a running session reloads a changed installed definition is
  not verified. The profile path is covered by fixture tests only.
- Not enforced or not migrated: concurrency and delivery mode; the runtime never executes a configured command. User-instruction
  overrides, machine-local inputs, the `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy
  start-task CLI, validator profiles, YAML-based workflow discovery and any
  active Dayflow configuration remain unmigrated. Hosted CI results belong to the pull request.
- A configured `scratch_dir` must already be ignored. Run `prepare` before `start`: it adds the
  `.kordrun/` fallback (unconfigured repositories) and the `.dayflow/` store to Git's local exclude
  file, and a prompt saved in `.kordrun/` earlier makes `start` report a dirty tree. No workflow copies
  or active configuration are added to the consuming repository.
- Repository-specific tools and manual acceptance come from its instructions, not inferred defaults.
- The full plugin/configuration migration and Dayflow pilot remain future roadmap acceptance.

## Audit and telemetry

Prompts, actual answers, plans, decisions, exact worker handoffs/results and verification stay under
the consuming repository's task directory (`docs/tasks/<id>/`, or `<tasks.root>/<id>/`). Use the installed recorder; its evidence hash checks remain intact, with additive numbered follow-up and `config-resolution` events. New task metadata records the installed plugin version/hash; a direct source invocation
has no installed-artifact proof. Source provenance does not prove which runtime model was selected.

Task and follow-up final reports are saved under outcomes/ and recorded with a hashed outcome event.
See [the outcome protocol](../plugin/docs/OUTCOMES.md) for corrections, historical gaps and the
separate final-commit/CI observations. This is coordinator-authored evidence, not transcript capture.

Global hooks write nothing for unbound or legacy Dayflow sessions. Binding opts one actual session
into Kordrun capture. Before binding, SessionStart and any early requests may be absent. Configured,
requested and observed profiles stay separate. When a task has profile evidence, the report adds a "Dispatch profiles" section comparing to-send, installed, hook-sent and observed values. Observations are attributed to a dispatch only when its runtime ID belongs to that dispatch alone. An original call and its resumes, or a call that Claude continued automatically (several activations under one runtime ID), show unknown per-dispatch observations, and their shared telemetry appears once under "Shared runtime telemetry". Reports retain missing/partial capture warnings.

Binding registers the project/session with an existing compatible local collector store when present.
It never installs, starts or changes the collector service or telemetry settings. Without that store,
lifecycle metadata is saved in the checkout but API-request token capture is unavailable. Collector
health alone is not proof of arriving events. No transcript or prompt body enters telemetry storage.

The plugin artifact is an explicit allowlist with LF-normalized source hashes. It excludes historical
audits, collector/service code, credentials and local state. npm archives remain private/unpublished.

## Implementation references

- [Shared protocol](../plugin/docs/WORKFLOW.md)
- [Audit schemas](../plugin/docs/AUDIT.md)
- [Claude personal plugin loading](https://code.claude.com/docs/en/plugins/create#make-a-plugin-load-in-every-session)
- [Plugin hooks and path variables](https://code.claude.com/docs/en/plugins/components)


Projects still enabling legacy agent-audit.mjs hooks (including Dayflow) keep their existing workflow
until explicit migration. Kordrun refuses new task entry/binding there and suppresses its own hook
capture, preventing duplicate events. User-level discovery does not automatically migrate a project.
