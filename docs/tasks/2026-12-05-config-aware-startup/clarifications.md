# Clarifications

One batch asked after the plan draft (agents/001-planner-result.md §9), on 2026-12-05, through the
Claude Code question dialog. Questions and options are reproduced as presented; answers are the
user's actual selections.

## C1 — configuration difference between checkout and selected base/branch (plan Q3)

Question: Config-aware startup: the configuration in your current checkout can differ from the one
at the base or branch the new task starts from. The loader reads the working tree, so the target
config can only be fully validated where its files exist. How should startup handle that?

Options:
1. Temp worktree (Recommended) — Validate the target config in a temporary detached worktree, then
   remove it. Switch only after it passes, and never rewind refs automatically. If a rare failure
   happens after the switch, no task files are written and the tool prints the exact state plus
   manual cleanup commands.
2. Switch, auto-restore — Switch first, then validate. On failure, restore refs automatically and
   losslessly: switch back, delete the branch just created, and compare-and-swap a fast-forwarded
   branch back to its old commit. No stash, reset --hard or force.
3. Refuse differences — Refuse before any mutation if the config file differs between the checkout
   and the target. You then update the checkout or use a worktree yourself. Simplest, but stricter.

**Answer: Temp worktree (Recommended).**

## C2 — historical unconfigured task resumed after the repository adds kordrun.config.json (plan Q1)

Question: A task started without configuration is resumed (for example via /kordrun:follow-up)
after the repo adds kordrun.config.json. What should happen?

Options:
1. Adopt from now (Recommended) — Re-resolve. If the config is valid and doesn't conflict with the
   task's fixed branch, base or workflow, append the first config-resolution record. The earlier
   period is reported as "configuration not recorded", with no backfill. From then on the task
   counts as configured.
2. Refuse resume — Refuse to resume an unconfigured historical task while a config file exists. It
   can only resume once the config is removed.

**Answer: Adopt from now (Recommended).**

Plan questions Q2 and Q4 were not asked; they are agent choices recorded in decisions.md.
