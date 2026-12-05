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
- Not enforced or not migrated: commands, verification rules, required CI checks, manual acceptance,
  docs, concurrency and delivery mode are guidance only and never executed; configured model, effort
  and `max_turns` are listed as not applied; user-instruction overrides, machine-local inputs, the
  `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy start-task CLI, validator profiles, CI
  readiness, shell rendering and any active Dayflow configuration remain unmigrated.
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
requested and observed profiles stay separate. Reports retain missing/partial capture warnings.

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
