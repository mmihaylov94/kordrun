Actual result of D023 (W-reviewer review round 2), as returned in the completion notification. The harness
prefixed the result with a note that it matched an instruction-shaped pattern ("settings-json") and neutralized
control tags; the content names `.claude/settings.json` as a reviewed file, nothing directive.
Usage reported: 45 tool uses, 317282 ms (this run).

Coordinator note (not part of the result): the opt-in runs the reviewer lists as not yet in had already completed on
S2 when this report arrived (evidence/007-optin-dayflow-tests.md, 33/33 pass, 0 skipped).

---

I found no merge-blocking code defects in round 2. The exception paths of all eleven round-1 repairs are fixed; three should-fix items and eleven minor ones remain. Two limits on this pass:

- **No shell this session.** I couldn't run `git -C … show 87b0818`. I read the files in the `dayflow-kordrun-config` worktree directly, so I have not confirmed that it sits at 87b0818, and I didn't see the commit's diff.
- **V1 is still open.** The opt-in runs of `legacy-capture`, `dayflow-equality` and `dayflow-live` on S2 are not in yet. Under D-05 that is the coordinator's check.

## Merge blocker
None in code.

## Should fix

**R2-1. S2 is fixed for errors, but a killed process can still leave the task stuck (A).**
- **Evidence:** `task-record.mjs:920` writes the new resolution evidence first, then the override record, then the resolution record at `:926-928`. The cleanup at `:929-934` runs only when an exception is thrown.
- **Failure scenario:** the process is killed or the machine loses power between those writes. `config/NNN-resolution.json` is left with nothing referencing it.
  - The next `resume` computes a resolution without the override. Its bytes differ, so `writeNewEvidence` refuses with "Unreferenced configuration evidence already exists" (`:889`).
  - Only a retry of the identical override recovers, because only that reproduces the same bytes.
  - `appendConfigResolution` has the same window (`:852-859`); that part predates this task.
- **Why it matters:** D-05 asked that the next override or resume recover without anyone deleting evidence by hand. OV-21 tests only the exception path.
- **Fix:** let `resume` adopt or skip leftover evidence it can prove nothing references, or record this as a known limit.

**R2-2. `plugin/docs/WORKFLOW.md:131` tells agents to record something the runtime refuses (A).**
- It lists `/task/delivery_mode` as taking `pull-request` or `local-commit`.
- The loader accepts only `local-commit` (`config-loader.mjs:1104-1108`).
- An agent recording "deliver by PR after all" gets exit 1.
- This is a packaged file, so fixing it triggers the D-06 relocated-artifact reruns.

**R2-3. The skills give no instruction for unconfigured tasks (A).**
- **Evidence:** `plugin/skills/task/SKILL.md:32-37` (and the same text in `bug`, and `follow-up:27`) says to record every configuration-changing instruction with `runtime override`. It doesn't say this applies only to configured tasks, and it explains exit 1 only.
- **Failure scenario:** in an unconfigured repository, this one included, `override` exits 3 with `not-configured` and the agent has no instruction for that case. The commit skill's general "Respect … local-only" rule (`commit/SKILL.md:12`) is the only fallback.
- **Also:** the list of instruction kinds leaves out model and effort changes, which the loader accepts.

## Minor

- **R2-4. Docs lag behind S1 (A).** `ci/SKILL.md:42-44` and `WORKFLOW.md:216` still describe applicability as "runs for a pull request". A push trigger that lists the task branch now also makes a workflow applicable (`ci-inventory.mjs:380-388`).
- **R2-5. Name decisions make the fallback job list matter (A).**
  - With M6, a workflow the scanner can't parse is now fully resolvable, so `fallbackJobKeys` (`ci-inventory.mjs:433-448`) is effectively treated as the complete job list.
  - It misses quoted job keys and `build :`. Decisions for those jobs are refused as `decision-unknown-fact` (`:609`), and "jobs cannot be listed" fires only when the list is empty (`:636`).
  - Impact is limited: the workflow-level run disposition (`ci-readiness.mjs:523-540`) still covers every job. Only the per-check names of a missed job go unenforced.
- **R2-6. M1 changes the headline but not the code (A).**
  - `verifyConfigured` still reports a machine-local failure as the precondition `config-invalid` in JSON (`plugin-runtime.mjs:263-266`), while the message headline now says machine-local.
  - `validateInWorktree` drops the `machineLocal` flag when it cleans the result (`project-context.mjs` around line 150). Its S7 headline therefore stays the config one, though this is practically unreachable because S1 fails first.
- **R2-7. Machine warnings now go into recorded evidence (A).**
  - `project-context.mjs:67-70` puts machine-local warnings into every recorded resolution, for example "both set to the same path" or the M2 collector warning.
  - They contain labels only, but they put this machine's state into tracked evidence. Changes to them never trigger an append. This needs accepting or documenting.
- **R2-8. One Dayflow doc statement is now stale (D).** `docs/AGENT_AUDIT.md:122-125` says a worktree without collector-aware hook code "cannot be routed: its sessions stay unknown and are deleted". The plugin hook routes through its own audit store (`plugin-runtime.mjs:508-517`), so bound sessions in such a worktree are kept. The statement now describes only the collector's `register`/`status` display.
- **R2-9. Two Dayflow CI details are not represented in the config (D).**
  - CI also checks Room schemas (`android-ci.yml:59-66`), but no command or verification rule covers that.
  - `android-build` renders `./gradlew build` without CI's `--continue` and the other flags.

  Neither is wrong for local rendering; I'm listing them for awareness.
- **R2-10. Weak test assertions (T, A).**
  - **OV-21** (`override-runtime.test.mjs:491-492`) checks only that the local-commit refusal is absent for the `published` delivery, not that the delivery was recorded. It then applies local-commit after that delivery, a state the protocol wouldn't produce.
  - **E-05** (`dayflow-live.test.mjs:35-37,80`) traces command tokens by substring against one joined text, so a truncated token passes.
  - **DE-L1 and DE-L2** (`dayflow-equality.test.mjs:139-144,149-154`) silently skip their checks when a file or the `PROFILES` export is missing. DE-L1's `max_turns` falls back to the config's own value, although `:137` does compare against the agent definitions.
  - **LC-01b** (`legacy-cli.test.mjs:80`) skips when commit 1a044c8 isn't in the clone. Hosted CI's default shallow checkout won't have it, so the byte-for-byte before/after comparison runs only locally.
- **R2-11. Resume of an older configured task: no test from an old record (T).**
  - By reading the code, a task recorded by the 1a044c8 runtime still resumes as "unchanged". The loader's task-layer applied-entry shape (`config-loader.mjs:1155`) is untouched by this diff, and `changedSources` filters out machine-local entries.
  - No fixture actually resumes a task recorded by the old runtime. The existing "unchanged" tests (`config-runtime.test.mjs:563-617`, `override-runtime:318,488`, `machine-local:367`) all start their task with the candidate runtime.
  - Real exposure is small: neither Kordrun nor Dayflow has committed configured tasks.

## Checked and satisfied

- **S1:** `ci-inventory.mjs:380-388` follows D-05. Its caller passes the head branch from `task.json` (`ci-readiness.mjs:737-738`). The other callers (the tests and `dayflow-equality:161`) leave it null, which keeps push filters undeterminable; DE-L3 is unaffected because Dayflow's workflows trigger on `pull_request`.
- **S2, exception path:**
  - `appliedTaskOverrides` (`task-record.mjs:878-881`) drives both supersession (`:907-908`) and the overrides fed back to the loader (`project-context.mjs:75-78`).
  - New evidence is removed when its record write fails (`:929-934`, `:860-863`), and identical leftover bytes are reused (`:884-893`).
  - Replay stays consistent: `supersedes` is computed only from applied overrides.
- **S3:** `start-task.mjs:298`.
- **M1:** `project-context.mjs:58-60,92-96`; `start-task.mjs:299`.
- **M2:** `machine-local.mjs:213-226,290`, with the warning carried by `project-context.mjs:67-70`. The collector side still refuses.
- **M3:** `machine-local.mjs:54-65,241`.
- **M4:** `collector.mjs:594-615,672-678`.
- **M5:** `ci-inventory.mjs:298-311`, applied to workflow names (`:316`) and job names (`:449`).
- **M6:** `:567-572,602-606,622-623,651-655`.
- **M7:** I traced the key, sequence-item, flow and plain-scalar cases through `:30-50`.
- **M8:**
  - `gitBytes` (`start-task.mjs:16-18`, 8 MiB buffer);
  - `readGit` in ci-readiness (`:737`);
  - `deriveInventory` accepts raw bytes only and decodes strictly (`:539-544`).

  Every caller supplies bytes: `verification-fixtures.mjs:374` passes `gitBytes`, and `dayflow-equality`'s `gitIn` reads with `encoding: 'buffer'` (`:118`).
- **Dayflow, from the files on disk:**
  - `required_checks` equal the real check names (`android-ci.yml:19`, and the include labels at `workflow-tools.yml:20,26-30`).
  - The `workflow-tests` and `workflow-validate` argv match CI (`workflow-tools.yml:58,61`).
  - The Gradle commands use cwd `apps/mobile`, share one exclusive group and use both wrappers. `checkSharedSources` exists (`composeApp/build.gradle.kts:118`), and `check` depends on `assembleAndroidDeviceTest` (`:132`), as the `android-build` description says.
  - `.claude/settings.json` contains only `autoMemoryEnabled: false`.
  - The validator rejects a `hooks` key or any `agent-audit.mjs` reference in `.claude/settings.json` and in a tracked `settings.local.json`, and exports `PROFILES` (`validate.mjs:11-16,76-90`).
  - The C5 wording is accurate (`AGENT_AUDIT.md:47-48,114-119`).
  - Kordrun behaviour is tied to the required version rather than described as merged (`CLAUDE_WORKFLOW.md:12-13`, `AGENT_AUDIT.md:41,103-105`).
- **Skills and plugin docs:** the stop line "committed locally; CI not run; not ready" appears consistently in the task, bug, commit, ci, test and follow-up skills. The ci skill and `WORKFLOW.md` describe name decisions, and the "Task overrides" section matches the pinned exit codes, apart from R2-2.

## Not reviewed

- **The Dayflow commit as a diff.** I couldn't see removed lines, and I didn't read `workflow.test.mjs`'s new tests, `AGENTS.md`, `CLAUDE.md`, `README.md`, the roadmap or the contract status note. I also didn't confirm that the `androidApp` `assembleDebug` and `installDebug` tasks exist.
- **The loader's copy of the path rule.** I didn't compare `config-loader.mjs:788` byte for byte with `machine-local.mjs:54`.
- **New and updated tests.**
  - New tests: ML-17..19, CI-17..22, LC-07..11.
  - Updated tests: RC-11 and `collector.test.mjs`.
  - Of the requested files, I covered `validator-profiles` only by its test names, and read `override-runtime` only around OV-21.
- **`plugin/docs/AUDIT.md`**, and the bug, test and follow-up skills beyond the lines that matched my searches.
