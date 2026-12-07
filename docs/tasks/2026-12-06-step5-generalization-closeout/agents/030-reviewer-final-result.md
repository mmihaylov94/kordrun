Actual result of D030 (W-reviewer final pass), as returned in the completion notification. The harness prefixed
the result with a note that it matched an instruction-shaped pattern ("settings-json") and neutralized control tags;
the content names settings files as reviewed items, nothing directive. Harness entities `&lt;` restored to `<`.
Usage reported: 19 tool uses, 240842 ms (this run).

---

# D030 final review (snapshot S3, fingerprint 0b6ff654…94859d)

**I can't recommend closing the gate yet, for three reasons:**
- **Concurrency regression from R2-1.** The round-2 evidence fix has opened a path that can corrupt a task's audit when two writers run at once. It needs your decision.
- **R2-7 not fully documented.** D-07 asked for it and I could only partly confirm it.
- **No real check results yet.** The `[COORDINATOR FILLS]` cells are still placeholders.

No code finding is a merge blocker. About half the scope wasn't reached; the list is at the end.

**Limits of this review:** I had no shell, so I could not run `git diff` or `git show`, or any test. I could not confirm that the Dayflow worktree HEAD is 5d4c7a2 or that it was rebased onto 5292be1. Every pass/fail count below comes from a worker's report, not from me.

## Merge blockers

None in the code.

## Should fix (owner decisions)

**SF-1. Concurrent writers can now corrupt a task's audit (owner A).**
- **Where:** `writeNewEvidence` at `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs:890-905`.
  - It is called from `appendConfigResolution` (`:852`, cleanup at `:860-863`) and `appendTaskOverride` (`:932`, cleanup at `:941-946`).
  - When it finds an unreferenced `config/NNN-resolution.json` whose bytes differ, it renames that file to `.orphaned-<k>.json` and writes its own.
- **Failure scenario:** two runtime processes on the same task, for example `resume` in two sessions, or `override` alongside `resume`, pick the same ordinal N.
  1. A writes `config/N-resolution.json`.
  2. Before A writes its record, B sees the file, renames it aside and writes its own bytes.
  3. A then writes `records/N.json`, which holds the hash of A's bytes. The file now holds B's bytes, so the hash no longer matches.
  4. B's record write fails with EEXIST. B's cleanup only removes evidence when the record file is absent, so B's evidence stays.
  5. The task's audit no longer verifies: `resume`, `report`, `dispatch-profile` and `delivery-context` fail on it. Nothing reports the problem at write time.
- **Why it's a regression:** before R2-1, B stopped with "Unreferenced configuration evidence already exists", which was safe. I found no task-level lock in either writer.
- **What the test covers:** OV-22 only exercises a single writer that was killed, so this race is untested.
- **Options:**
  - Take an exclusive `wx` lock on the task around evidence plus record.
  - Or, after writing the record, re-read and re-hash the evidence and fail loudly on a mismatch.
  - Or only set a file aside once it is clearly stale.

**SF-2. R2-7 is only partly documented (owner: docs/coordinator).**
- **What D-07 requires:** `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\decisions.md:108` says to "Accept and document (labels only, no values; they never trigger an append)".
- **What I found:**
  - `c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md:114` says the resolver's warnings (labels only) join the result's `warnings`.
  - `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md:352` says sources carry labels only.
- **What I did not find:** a statement that these warnings are written into the recorded resolution evidence, or that a change in them never causes resume to append.
- **Unread:** `WORKFLOW_CONFIG_CONTRACT.md:123` and `:380` matched my search but were too long to display. They may already cover it.
- **If they don't:** add one sentence to contract §5 (machine-local) and to the resume/append rule in §13 or §15, and extend `CONFIG_LOADER.md:114`.

## Minor

**MI-1. The historical-resume fixture breaks on version bumps (owner T, coordinator to note).**
- **What happens:** HR-02 fails whenever the shared-defaults label (`shared:0.1.0-dev.0`) or the package version changes. The fixture under `c:\Users\mmiha\Programming\kordrun\tests\fixtures\historical-resume\2026-12-06-historical\` records both.
- **Status:** the failure is the correct signal, and T documented it in `c:\Users\mmiha\Programming\kordrun\tests\fixtures\README.md`.
- **Gap:** no release checklist mentions recapturing the fixture or expecting this failure.

**MI-2. T changed a git setting on your machine (coordinator to tell the user).**
- **What T reports:** a WSL attempt added `safe.directory *` to your WSL user's global git config. T removed it but could not confirm what was there before (`agents/027-test-writer-repair2-result.md:46`).
- **Impact:** no repository impact, but it was a change outside the repository, made during a worker run.

## Checked and satisfied

- **R2-1, single writer killed mid-write:**
  - `writeNewEvidence` reuses identical bytes and renames rather than deletes.
  - It stops with an error once 999 set-aside names are taken.
  - The user is told: `plugin-runtime.mjs:441`, used at `:417` and `:435`, and `set_aside_evidence` at `:635`.
  - I confirmed this from the code; OV-22's coverage is as A describes it.
- **R2-5:**
  - `ci-inventory.mjs:614` refuses an unknown job decision only for files the scanner can parse.
  - `:642-648` adds decided keys for files it can't parse.
  - A's extra change, the fallback key regex at `:480`, reads quoted keys and `key :`, and its plain-key pattern matches GitHub's job-id rule (a letter or `_` first, then letters, digits, `-` or `_`). I accept that deviation.
- **R2-6:** `plugin-runtime.mjs:266` sets `machine-local-invalid` when the machine-local configuration fails.
- **R2-3, runtime side:** the runtime does emit `not-configured` for override (`plugin-runtime.mjs:605`).
- **Fixture hygiene:**
  - The historical task uses project `rt-demo`, base ref `upstream/trunk`, a deterministic base commit and tasks root `work/audit`.
  - There is no absolute path, user name or secret in it.
  - Per T's report, the golden is placeholdered and LC-01c asserts it contains no absolute path or hash.
- **Dayflow, R2-8:** `docs/AGENT_AUDIT.md:122-127` is accurate.
- **Dayflow `workflow.test.mjs`:**
  - `:580-608` rejects legacy hooks, including an empty hooks key, tracked versus untracked `settings.local.json`, and auto-memory.
  - `:610-625` checks that PROFILES equals the config's `agents.profiles` and that `max_turns` equals `maxTurns`.
- **Still valid from earlier passes:**
  - Dayflow `kordrun.config.json` matches the workflows and Gradle tasks (`composeApp/build.gradle.kts:118` and `:132`).
  - `.claude/settings.json` sets auto-memory off.
  - Dayflow `validate.mjs` rejects legacy hooks.

## Not reached

- **R2-2, R2-3 and R2-4 text:** A's claimed edits at `plugin/docs/WORKFLOW.md:131` and `:216-218`, `plugin/skills/task/SKILL.md` and `plugin/skills/bug/SKILL.md` (`:32-39`), `plugin/skills/follow-up/SKILL.md:26-31` and `plugin/skills/ci/SKILL.md:43-44`.
- **Test bodies:** OV-21, E-05, DE-05, DE-L1/L2, LC-01b/c/d and HR-01 to HR-04, beyond the fixture contents.
- **Dayflow at 5d4c7a2:** AGENTS.md, CLAUDE.md, README.md and docs/CLAUDE_WORKFLOW.md, plus the commit identity and the rebase.
- **Kordrun docs rewritten by W-docs (step 3):** none were checked against the code beyond the R2-7 search, and `agents/024-docs-apply-result.md` was not read.
- **Checks:** no tests were run. Before the gate closes, the coordinator still needs to record:
  - the full suite;
  - the opt-in Dayflow live and equality runs (T reports 21 of 21);
  - the CI results.
