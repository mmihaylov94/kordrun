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

The follow-up is appended under `docs/tasks/<task-id>/follow-ups/F001/`; parent worker records remain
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
ignored scratch paths, starts a new branch unless one is explicitly supplied, and binds the actual
Claude session before delegation. A skill cannot erase conversation history; new unrelated tasks need a fresh conversation or /clear.
An existing record resumes its recorded workflow and branch. Unrelated work is never stashed/reset.

An explicit full workflow invocation authorizes its verified branch commit, push and PR unless the
request narrows delivery. All applicable current-head CI and manual gates govern readiness. Never
merge automatically. Default tool permissions still apply.

## Bootstrap limits

- Fixed defaults: `origin`, its advertised default branch, `docs/tasks/`, `feat/` and `bug/`.
- The configuration loader exists in `tools/workflow/` ([CONFIG_LOADER.md](CONFIG_LOADER.md)) but the
  bootstrap does not call it, and it is not part of the installed plugin artifact. New tasks refuse
  `kordrun.config.json` rather than silently ignoring policy.
- `.kordrun/` and legacy-compatible `.dayflow/` scratch entries are added only to Git's local exclude
  file when needed. No workflow copies or active configuration are added to the consuming repository.
- Repository-specific tools and manual acceptance come from its instructions, not inferred defaults.
- The full plugin/configuration migration and Dayflow pilot remain future roadmap acceptance.

## Audit and telemetry

Prompts, actual answers, plans, decisions, exact worker handoffs/results and verification stay under
the consuming repository's `docs/tasks/<id>/`. Use the installed recorder; its evidence hash checks remain intact, with additive numbered follow-up events. New task metadata records the installed plugin version/hash; a direct source invocation
has no installed-artifact proof. Source provenance does not prove which runtime model was selected.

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
