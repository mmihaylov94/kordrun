Actual result of D014 (W-dayflow), as returned in the completion notification (harness entities `&lt;`
restored to `<`). Usage reported: 116 tool uses, 1246355 ms.

---

W-dayflow is finished and committed locally as **87b0818** on `feat/2026-12-06-kordrun-config` (parent `2885467`). Nothing was pushed, Gradle was not run, and I did not touch the main Dayflow checkout. On both Windows and WSL the tests show 0 failures and the validator passes. `git diff origin/main --stat -- docs/tasks` is empty.

**Diff summary** (11 files, +341/−156; all in `c:/Users/mmiha/Programming/dayflow-kordrun-config/`):
- **`kordrun.config.json`** (new): the example with the required changes:
  - `$schema` set to `docs/workflow-config/project-config.v1.schema.json`. That path exists in Dayflow.
  - An active `$comment`.
  - The `commands.$comment` now says commands are rendered, not executed (it used to say "Never executed from this example").
  - The new `android-build` description.
  - `docs/ROADMAP.md`, `docs/DATA_MODEL.md` and `docs/ARCHITECTURE.md` added to `docs[]`, with `when` text taken from AGENTS.md (the Scope section and "update scope, model and architecture documents").
- **`.claude/settings.json`**: now only `{"autoMemoryEnabled": false}`. There were no other keys.
- **`tools/workflow/validate.mjs`**:
  - New exports: `PROFILES` (role → `{model, effort}`, frozen) and `LEGACY_HOOKS_MESSAGE`.
  - It rejects a `hooks` key or any `agent-audit.mjs` text in `.claude/settings.json`, and in `.claude/settings.local.json` only when that file is tracked (checked with `git ls-files --error-unmatch`). The message starts `<path>: legacy hooks; Dayflow captures through the user-level Kordrun plugin…`.
  - autoMemoryEnabled must be false, and other keys still give the "permission expansion" error. All other checks are unchanged.
- **`tools/workflow/workflow.test.mjs`**: two new tests.
  - Reintroducing the legacy hooks, or an empty `hooks` key, fails. A tracked local settings file with hooks or an `agent-audit.mjs` reference fails. An untracked one is ignored. Auto-memory turned on fails.
  - `PROFILES` must equal `agents.profiles` in the root config, read with `JSON.parse`. All seven roles are required, and each `max_turns` must equal the `maxTurns` in `.claude/agents/dayflow-<role>.md`.
- **`agent-audit.test.mjs`**: not changed, because it did not fail.
- **Guidance**: AGENTS.md, CLAUDE.md, README.md, `docs/CLAUDE_WORKFLOW.md` (new sections "New tasks: the Kordrun plugin" and "In-flight historical tasks"), `docs/AGENT_AUDIT.md` (new section "Capture through the Kordrun plugin", plus retention and bind text), and the roadmap (status, step 3 note, step 5 progress, step 10 note). The contract got a status note only, and its old status line is now labelled "Step 3 status (2026-12-05)".

**Loader results** (current Kordrun candidate loader): `windows` and `linux` both `ok: true` with empty `diagnostics` and `warnings`. The project source sha256 is `b9320620b95da43cf648986aacd2b8614ae5b8c0824ef6fe535f7454f60a17ba`, the same before and after commit.

**Effective values vs V-07 and E-01..E-10** (everything matches):

| Case | Effective value |
|---|---|
| E-01 | `tasks.root` is `docs/tasks` |
| E-02 | `scratch_dir` is `.dayflow`; the git-ignore check passed |
| E-03 | github, `mmihaylov94/dayflow`, `main`, `origin`, `protected_branches: []`, base `origin/main` |
| E-04 | `feat/` and `bug/` |
| E-05 | Five Gradle commands, cwd `apps/mobile`, exclusive group `gradle`. Windows uses `./gradlew.bat …`, Linux `./gradlew …`. Only host-tests has `extra_args: true`. `workflow-tests` and `workflow-validate` use cwd `.` and the same argv as CI. |
| E-06 | planner opus/high/30, plan-critic opus/xhigh/25, implementer opus/high/80, test-writer sonnet/high/60, code-reviewer opus/xhigh/40, docs-updater sonnet/medium/30, bug-investigator opus/xhigh/50. Configured equals effective; the new test enforces this. |
| E-07 | 3 active agents, 2 implementers |
| E-08 | 15 docs (the original 12 plus 3) |
| E-09 | `android-ui` with the procedure in `.claude/skills/dayflow-ui-review/SKILL.md` |
| E-10 | "Android checks", "Workflow tooling checks (Linux)", "Workflow tooling checks (Windows)" |
| V-07 | The constants in `start-task.mjs`, `task-record.mjs` and `fingerprint.mjs` are unchanged and equal the config. The validator profiles are now tested against it. |

**Checks:**
- **Windows** (worktree): the three-file `node --test` run gave 231 tests, 229 passed, 0 failed, 2 skipped because of the platform (executable mode, symlink). `node tools/workflow/validate.mjs` exited 0. No special environment was needed, since `docs/CI.md` and CI set none.
- **WSL** (Ubuntu, node 22.23.5 via mise, scratch clone `/tmp/dfk` at 87b0818): 231 tests, 229 passed, 0 failed, 2 Windows-only skips. The validator exited 0.
- **Deviation from the brief**: the `git clone --no-local` from the worktree failed in WSL. The worktree's `.git` file holds a Windows path into the shared git dir, and cloning from that dir would read the forbidden checkout. Instead I ran `git bundle create` from the worktree into `C:\Users\mmiha\AppData\Local\Temp\claude\s\316602489812\scratchpad\dfk.bundle` and cloned the bundle in WSL. I did not run any gc, prune, worktree, remote or fetch commands.

**Doubts and decisions for you:**
1. **Retention change beyond the documented gap.** The collector keeps a session only if a hook event or `bind` registered it. Before, Dayflow's project hook registered every Dayflow session. Now a Dayflow session never bound to a task, such as an ordinary coding chat, is deleted as unknown within 24 h, including its token data. I documented this in AGENT_AUDIT.md. It goes further than "events before bind are not captured", so the outcome should probably mention it.
2. **Stale collector warning.** Because the collector is unchanged, `collector.mjs register` still warns "does not run the Dayflow audit hook" for Dayflow (it checks settings for the old hook). I documented it as expected rather than changing the collector.
3. **Collector test fixture.** `collector.test.mjs` `makeProject` copies the real `.claude/settings.json`, so its "hooked" fixture is now hook-free. The tests still pass because routing doesn't depend on settings, but those tests now check something slightly different.
4. **Files outside my ownership.** `.claude/skills/dayflow-task/SKILL.md:50` ("Hooks record lifecycle metadata automatically") was left unchanged.
5. **Version wording.** The docs name the required Kordrun version only as "the version from the Kordrun pull request linked in the Dayflow pull request, or later". Once the Kordrun PR or version exists, it could be pinned. Statements about how the Kordrun plugin captures in-flight tasks and resolves `KORDRUN_AUDIT_HOME` are tied to that version, not stated as merged behaviour.
6. **Schema copy.** `$schema` points to Dayflow's own schema copy, which differs from Kordrun's in `title` and `$comment` and may not include later amendments. The Kordrun loader accepted the file regardless.
7. **Not checked.** `max_turns` is compared only with Dayflow's own `dayflow-*` agent files, not with the `kordrun:*` agent files the plugin installs. That comparison is Kordrun's job under C3.
8. **Scratch copies.** `/tmp/dfk` in WSL and the bundle are still there for reuse.
