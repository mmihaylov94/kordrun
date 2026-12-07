# D042: review of follow-up F001 (lock takeover and lock diagnostics)

**Verdict: no merge blocker.** The fix closes the reported WSL/Windows race and redacts every lock diagnostic. One thing should be fixed before the push: the coordinator still needs to scrub personal paths from two audit files. The approval depends on the coordinator's Windows and WSL full checks and the hosted CI, because the Linux branches have not run yet.

I had no shell, so I could not run `git diff 8a2146f` or any test. I reviewed the changed files directly, and I could not confirm that Dayflow, the installed plugin and the collector are untouched.

## Merge blockers

None.

## Should fix

**F1. Your user name appears in the committed task audit (owner: coordinator, before push).**
- **Where:**
  - `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\follow-ups\F001\agents\038-implementer-a-lock-result.md:45`
  - `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\follow-ups\F001\agents\040-test-writer-lock-continue-result.md:61` and `:67`
  - `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\follow-ups\F001\agents\039-test-writer-lock-prompt.md:56`
- **Problem:** these lines hold absolute Windows profile paths that include your user name. The repository is public, so pushing would publish them.
- **Fix:** shorten them to `<scratch>`, as was done for 036.

## Minor

**F2. A narrow takeover gap remains, and the docs don't mention it (owner A; docs).**
- **Where:** `takeOverLock` at `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs:1025-1034`.
- **Two contenders alone are safe:** the loser either gets ENOENT, or moves the winner's lock, sees different bytes, and puts it back.
- **Failure scenario:**
  1. B and C both find the same dead-owner lock stale.
  2. B takes it over and re-creates its own lock.
  3. C renames B's live lock away to compare it.
  4. The lock path is now empty until C puts B's lock back. A writer D arriving in that window creates a lock with no takeover and enters while B is still writing.
- **Wider case:** if the put-back `linkSync` fails (no hard links on exFAT or some network shares, or a transient EPERM on Windows), the catch at `:1029` swallows the error. Every later writer can then enter while B is still writing.
- **Likelihood:** this needs a lock left by a crash, plus two simultaneous takeovers.
- **Fix:** list it as a known limit in contract §15, or serialize takeovers with a `wx` claim file instead of renaming the lock away.

**F3. Two process-space cases are unverified (owner A; docs).**
- **Windows containers:**
  - On win32 the identity is only platform, host and boot instant (`task-record.mjs:944-946`).
  - A process-isolated Windows container shares the host's kernel, so it has the same uptime. If it is also given the host's name and a bind-mounted checkout, it counts as the same space.
  - Its `process.kill` on a host PID would then likely report ESRCH, so it could take over a live lock.
- **WSL1:** the code is safe only if WSL1 fails to read `/proc/self/ns/pid` (which returns null) or gives distinct values per distribution. Neither was observed; the probe covered WSL2.
- **Docs:** the contract says a lock from another container is refused (`c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md:381`). That needs a qualifier for these two cases.

**F4. Contract formatting and a broken link (owner: docs).**
- **Where:** `WORKFLOW_CONFIG_CONTRACT.md:381`.
- **Merged bullets:** the line ends `…follow-ups/F001/)).- **Machine-local warnings in recorded evidence.**…`, so the machine-local bullet is glued onto the lock bullet and won't render as its own item.
- **Broken link:** the record link `../tasks/…` resolves from `docs/` to a `tasks/` folder at the repository root, which doesn't exist. The roadmap (`:73`) correctly uses `tasks/…`.

**F5. The tests carry RC-11-style flake risks (owner T).**
- **Host-name check:** `expectLocked` forbids the host name as a plain substring whenever it is 6 or more characters (`c:\Users\mmiha\Programming\kordrun\tests\override-runtime.test.mjs:632`). A host named for example `machine`, `another` or `checkout` matches the fixed recovery text, so the test would fail falsely. A test-only preload that fakes a host name would avoid this.
- **Dead PIDs:** `deadPid()` (`:677`) relies on a just-exited PID not being reused, but Windows reuses PIDs quickly.
  - It is used for the expected-success takeovers at `:751-754` and `:783-786`.
  - If the runtime started there happens to receive that PID, it sees a live owner and refuses, and the test fails.
  - OV-25c's `KILL_OUTCOME` preload (`:894-913`) already shows the deterministic way to do it.
- **Weak assertion:** OV-25a accepts any `task-locked` refusal (`:822`, `phrase: false`). It doesn't check that the reason is "another process space".

**F6. Small refinements (owner A; docs).**
- If the caller's own PID matches the recorded PID in the same space (PID reuse), the caller sees itself as the live owner and refuses (`task-record.mjs:1018`). Treating that case as stale would be correct, because the recorded owner must be dead.
- The recovery text never says how to find `<git-dir>`. In a linked worktree `.git` is a file, so adding "(the output of `git rev-parse --git-dir`)" would make manual recovery safer.

## Checked and satisfied

**Lock decisions** (`task-record.mjs:1008-1023`, `:1037-1054`):
- No file age is used anywhere.
- A takeover happens only for a schema 2 record whose process space equals the caller's and when `process.kill` reports ESRCH.
- EPERM counts as alive; any other error is uncertain.
- Schema 1, malformed, empty or partly written records, a null process space, and a caller with no identity of its own all refuse.
- If re-creating the lock after a takeover fails, the command always refuses; it never loops.
- Release still happens in `finally` and only while the lock holds its own bytes (`:1071`).
- PID reuse fails safe: a reused PID looks alive, so the lock is refused.

**Process-space identity:**
- **Linux:** the boot ID and PID namespace separate WSL2 distributions, containers, boots and Windows.
- **Namespace reuse:** if a namespace inode is reused, the old namespace has been destroyed, so its owner is dead.
- **Clock drift and the 120 s tolerance:** both only cause false mismatches, and a mismatch refuses.

**Live probe (evidence 002):** it shows the race refused in both directions, and dead-owner recovery working on both Linux (#7) and Windows (#9). The code agrees with that evidence.

**Redaction:**
- Every refusal names the lock by its label only. The holder is printed only as a validated PID and ISO timestamp, error codes are pattern-checked, and no host name is printed.
- An invalid lock file is now exit 3 `task-locked`.
- Other filesystem errors have the git directory replaced (native, forward-slash, realpath and raw absolute forms) in their message, `path` and `dest` (`:911-925`, `:1067`). The CLI prints only `error.message` (`c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs:721`).
- The stale note carries only the task path and the PID.
- No lock diagnostic is written into any record.
- The only lock callers are override and resume (`plugin-runtime.mjs:415`, `:433`, `:629`), and both map `task-locked` to exit 3 (`:643`, `:709`).

**Tests:**
- OV-25a reproduces the race deterministically: the second writer is spawned synchronously inside the first writer's write, with a faked holder space and a forced ESRCH.
- 040's before-fix table shows all 7 new tests failing on `8a2146f`.
- OV-24 and OV-25 b/c cover aged locks, schema 1, malformed records and forced EPERM, EIO and EINVAL outcomes.
- OV-26 covers a linked worktree for both override and resume, checking every spelling of the paths.
- OV-27's Linux branch tolerates `/proc` being unreadable.
- The only platform skip (OV-25a) gives its reason.

**Docs and skills:**
- These match the code: contract §15, `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:138-144`, `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md:167-172`, `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md:408`, `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md:73`, and the three skills.
- Handling of older and malformed locks is documented.
- The manual recovery is left to the user ("never remove the lock yourself").
- R3-1 is still stated as a known limit, and the code still computes the override and resume content before taking the lock, so R3-1 was not reopened.

## Not verified

- The diff itself and the scope claim (Dayflow, installed plugin, collector untouched).
- The Linux branches, which the coordinator runs next.
- Agent 041's result in detail.
