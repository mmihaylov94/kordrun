# Kordrun local workflows

## What the plugin provides

- `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up` workflows. Paste the command and the
  full multiline prompt as one message in a fresh Claude Code conversation (for follow-up, in the
  original conversation). Claude loads the requested workflow itself; no second invocation or
  separate prompt is needed. The lightweight route is the default (one implementer, who also writes
  focused tests and docs, and an independent code reviewer; a bug adds the investigator and a
  regression test writer). Add `--full` or ask explicitly for the full workflow (planner, critic,
  docs updater); the coordinator also escalates on recorded triggers. See docs/WORKFLOW.md, Routes.
- Batched audit recording (one `record` call, one immutable record per event), `verify run` for
  version 2 configurations (executes the committed configured commands in one call) and `ci wait`
  (read-only polling of the exact head). These are fixture-tested only.
- Supporting test, commit and CI skills.
- Seven agents used by the workflows.
- Lifecycle hooks that capture only sessions bound to a Kordrun task.

## Project configuration and instructions

Project instructions and configuration come from the consuming repository, not from this plugin.
Without kordrun.config.json the plugin uses origin's default branch, docs/tasks/ and feat/ or bug/
branches. With a committed, valid one, task startup and resume enforce its remote, branches, task
root and scratch directory and record config-resolution evidence; its other settings are guidance
only. See docs/WORKFLOW.md.

## Follow-up

Use /kordrun:follow-up <task-dir> plus the full prompt in the original conversation for
bounded corrections. Actual agents are resumed when available; replacements are recorded honestly.
Read docs/FOLLOW_UP.md. Original audit history is preserved, with numbered follow-up rounds.

## Build and install

From a Kordrun checkout or the private archive:

    npm run plugin:build
    npm run plugin:verify -- <artifact-dir>
    npm run plugin:install -- --artifact <artifact-dir> [--config-home <absolute Claude directory>]

The target Claude directory defaults to CLAUDE_CONFIG_DIR, then ~/.claude.

Installing an identical copy is a no-op. An edited install, a foreign one or a different version is
refused and nothing is changed. For the manual upgrade boundary, see "Upgrade and recovery" in
docs/USER_WORKFLOWS.md in the Kordrun repository.

No npm or registry publication exists.
