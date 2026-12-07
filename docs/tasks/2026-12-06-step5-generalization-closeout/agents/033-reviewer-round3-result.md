Actual result of D033 (W-reviewer review round 3, snapshot S4), as returned in the completion notification. Harness
entities `&lt;`/`&gt;` restored to `<`/`>`.
Usage reported: 33 tool uses, 338181 ms (this run).

---

# D033: review of repair round 3 (snapshot S4, fingerprint 7a6c4659…81e43111)

**No merge blocker.** The SF-1 fix holds for the case I raised: a second writer that overlaps the first is now refused and changes nothing. Two smaller gaps remain:
- the content of an override or resume is still computed before the lock is taken;
- the stale rule can misjudge a lock written from WSL.

**Limits of this review:** I had no shell, so I ran no git command and no test. A's counts (24/101/13/41) are A's own claims, not results I confirmed.

## Merge blockers

None.

## Should fix (owner decision; this predates round 3)

**R3-1. The next number is chosen inside the lock, but what gets written is computed before it (owner A).**
- **Where:**
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs:606` and `:625`: override reads the applied overrides and runs the loader dry run outside the lock, then passes `result.resolution` to `appendTaskOverride` at `:629`.
  - `:409-416`: resume computes `latest`, `changed` and `current` outside the lock.
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs:1010-1028`: re-reads the records under the lock but writes the content it was given.
- **Failure scenario:**
  1. An agent issues two `runtime override` calls in parallel, which is easy with parallel tool calls.
  2. Both read the same set of applied overrides S.
  3. A takes the lock, writes O00n with a resolution of S+a, and releases.
  4. B then gets the lock, writes O00n+1, and writes its resolution of S+b.
- **Why it is likely:** the locked section is very short compared with the work before it, so when two calls start together, "both succeed" is more likely than "second refused".
- **Result:**
  - Both overrides count as applied, but the latest resolution leaves out a.
  - B's output lists `applied_overrides` without a.
  - The audit permanently holds an override-phase resolution that never matched the applied set.
  - A resume racing an override has the same effect.
- **Why it is not worse:** `changedSources` compares override sets (`c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs:355`). So override and bind/record refuse with "run runtime resume first", and the next resume appends a correct resolution. I did not trace whether dispatch-profile also refuses in that state.
- **Fix:** pass the record count the caller read into both writers, and inside the lock refuse with `task-locked` (or "task changed, retry") if it differs.
- **Tests:** none. OV-23 only covers writers that overlap.

## Minor

**R3-2. The dead-process rule trusts the host name, which WSL shares with Windows (owner A).**
- **Where:** `task-record.mjs:923`.
- **Failure scenario:**
  - By default WSL2 uses the Windows computer name as its host name, and a checkout under `/mnt/c` resolves to the same `.git` lock directory.
  - A Windows writer checks a WSL process ID against Windows processes, wrongly finds it dead, and takes over a live lock (or the reverse).
  - That reopens the SF-1 corruption window, though only while the holder is in its very short write.
- **Fix:** record `process.platform` (or a boot ID) in the lock, and apply the dead-process rule only when it matches.

**R3-3. The lock error prints an unscrubbed absolute path from a linked worktree (owner A).**
- **Where:** `lockedError` at `task-record.mjs:943-945` embeds the lock path; `plugin-runtime.mjs:651` only scrubs the repository root.
- **Effect:** in a linked worktree the git directory sits outside the root, so `task-locked` prints something like `C:/Users/<name>/…/.git/worktrees/<wt>/kordrun/locks/…` to stdout. A acknowledged this.
- **Same problem:** the error `readLock` raises for a lock that is not a small regular file (`:909`) also carries the absolute path and goes out with exit 1. A linked worktree is a real case here: the Dayflow PR worktree is one.
- **Fix:** print the path as `<git-dir>/kordrun/locks/<name>.lock`.

**R3-4. Linked worktrees are untested (owner T/A).** OV-24 runs only in a main worktree. Nothing exercises `git rev-parse --git-dir` returning an absolute forward-slash path on Windows, or the message in R3-3. My reading is that `resolve(root, gitDir)` handles that path correctly.

**R3-5. The skills don't handle `task-locked` (owner A, or the coordinator's docs pass).**
- **Where:** `c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md:37`, `c:\Users\mmiha\Programming\kordrun\plugin\skills\bug\SKILL.md:37` and `c:\Users\mmiha\Programming\kordrun\plugin\skills\follow-up\SKILL.md:29` describe only "Exit 3 not-configured".
- **Risk:** an agent that gets exit 3 `task-locked` from override has no skill guidance, and might apply the instruction by hand without it being recorded.
- **Fix:** add "exit 3 task-locked: retry when the other command finishes". `plugin/docs/WORKFLOW.md:139` already says this.

**R3-6. Contract §4 doesn't describe the R2-1 set-aside (owner: docs/coordinator).**
- **Where:** `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md:112` says an interrupted override's "new resolution evidence is removed".
- **Actual behaviour:**
  - That is true only for a failure the runtime catches.
  - A killed process leaves the file behind. The next writer moves it to `config/NNN-resolution.orphaned-<k>.json` and reports it (`set_aside_evidence` in the override output, or a resume note).
- **Missing field:** neither `:380` nor the output list at `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:140-143` lists `set_aside_evidence`.

**R3-7. Contract §15 doesn't reflect R2-5 (owner: docs/coordinator).**
- **Where:** `WORKFLOW_CONFIG_CONTRACT.md:388` says a decision for "an unknown job … is exit 2".
- **Actual behaviour:** since R2-5 that holds only for files the scanner can parse. For a file it can't parse, the decided key is accepted and added as a job (`c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-inventory.mjs:614`, `:642-648`).

**R3-8. Small wording issue in USER_WORKFLOWS (owner: docs).** `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md:172` lists "YAML parsing of workflow files" as not migrated, but a documented YAML subset is parsed. "Full YAML parsing" would be accurate.

**R3-9. Possible flakiness in OV-24 (owner T).** The test takes a "dead" process ID from a just-exited `spawnSync` (`c:\Users\mmiha\Programming\kordrun\tests\override-runtime.test.mjs:672`). If Windows reuses that ID quickly, the takeover assertion at `:680` fails. This is unlikely.

## Checked and satisfied

**The lock itself (`task-record.mjs`):**
- **Critical section:**
  - Both writers re-read the records inside the lock and choose the ordinal and sequence there (`:855-863`; `:1010`, `:1017-1032`).
  - The views are also written inside the lock (`:876`, `:1045`).
- **Release:** happens in `finally` (`:968-972`), and only removes the lock while it still holds our own bytes.
- **No waiting:** a held lock refuses at once (`:958-962`).
- **Stale rule** (`:921-928`):
  - a lock is stale if its process is dead on this host, or if it is older than 10 minutes;
  - a young lock from another host is never stale;
  - a lock with unreadable content falls back to the age rule.
- **Takeover** (`:930-939`):
  - It renames the lock, compares the bytes, and puts the lock back if they changed.
  - With two writers racing for a stale lock, exactly one wins: the other gets ENOENT or a mismatch and refuses, and `:966` refuses again if creating the lock fails.
  - The three-writer gap A describes is real but narrow, and it leaves a `.stale-<uuid>` file behind.
- **Lock key:**
  - It is consistent because the task path is canonical: `taskLocation` (`:75-82`) requires the exact tasks-root prefix and a lowercase ID, and override normalizes the path at `plugin-runtime.mjs:592`.
  - The lock lives under the per-worktree git directory (`:898-901`), so it never lands in the working tree.
  - Calling `withTaskLock` is the only thing that creates the lock directory, so a resume with nothing to append creates nothing.
- **`record --input` is not locked**, but it cannot corrupt evidence:
  - it writes nothing under `config/`, and creates its records exclusively;
  - when its record takes a number a locked writer wanted, that writer goes through the existing cleanup or set-aside path (`:1037-1042`).

**Runtime mapping (`plugin-runtime.mjs`):**
- `task-locked` with exit 3 for override (`:643`, `:650-653`) and resume (`:709`).
- `stale_lock` in the override output (`:639`) and in the resume notes (`:441-444`).

**Tests:**
- OV-22 (`override-runtime.test.mjs:524-572`) asserts that the killed writer left its lock and that the retry took it over and reported it.
- OV-23 (`:620-650`) deterministically starts a second writer in exactly the SF-1 window, for both writers. It asserts the refusal, no extra or set-aside files, a verifiable audit, the lock released, and a successful retry.
- OV-24 (`:652-701`) covers:
  - a live lock refused with the lock untouched;
  - a young lock from another host refused;
  - a dead local process's lock taken over with nothing left behind;
  - an 11-minute-old lock taken over by resume;
  - the lock invisible to `git status --ignored`.

**Text checks from D030 now done:**
- **R2-2:** `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:131`.
- **R2-3:** task and bug `SKILL.md:32-39` and follow-up `:26-31`. The runtime does emit `not-configured` (`plugin-runtime.mjs:607-608`).
- **R2-4:** `WORKFLOW.md:218-220` and `c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md:42-44`.
- **Lock sentences:** `WORKFLOW.md:138-140` and `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md:167-170` are accurate.

**Docs checked against the code:**
- **Contract §5** (`WORKFLOW_CONFIG_CONTRACT.md:114-142`) matches `c:\Users\mmiha\Programming\kordrun\tools\workflow\machine-local.mjs`:
  - precedence, variable names, the test guard (`:19`) and the machine-file location (`:98-110`);
  - the 64 KiB limit (`:31`), the `machine.*` error codes (`:130-165`, `:242`) and the headline (`project-context.mjs:59`);
  - `STORE_CONFLICT` for two default stores (`:199`), the collector-default warning (`:207-222`) and `STORE_SPLIT` (`:357`).
- **Contract §15, CI inventory:** the 1 MiB limit (`ci-inventory.mjs:8`) and the push rules (`:380-390`) match `:383-384`.
- **CONFIG_LOADER.md** `:103` and `:114` are consistent with `project-context.mjs`.
- **USER_WORKFLOWS.md** `:149-181` is consistent with the code, apart from R3-8.

## Not reached

- **Contract:** §13, §15 lines 303-361 (the agent-profile slice), and §4 beyond `:99-112`.
- **CONFIG_LOADER.md:** everything outside lines 103-139.
- **Other Kordrun docs:** README.md, AGENTS.md, CLAUDE.md, docs/AGENT_AUDIT.md, docs/CI.md, VALIDATION_CASES.md and the ROADMAP.
- **Dayflow at 5d4c7a2** (carried over from D030): AGENTS.md, CLAUDE.md, README.md and CLAUDE_WORKFLOW.md, plus confirming the commit identity and rebase.
- **Test bodies:** OV-21, E-05, DE-05, DE-L1/L2, LC-01b/c/d and HR-01 to HR-04.
- **No tests were run.** The coordinator still needs to record real results for the full suite, the opt-in Dayflow runs and CI.

D030 items still open: SF-2 is in the coordinator's final docs pass. MI-1 (the fixture breaks on version bumps) and MI-2 (the WSL git setting) still need noting. SF-1 is resolved apart from R3-1 and R3-2.
