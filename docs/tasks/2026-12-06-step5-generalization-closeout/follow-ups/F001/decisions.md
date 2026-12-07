# F001 decisions

The owner's request (prompt.md) settles the behaviour. These are the coordinator's design choices within it; no
question to the owner was needed.

## F-D1 Process space, not host name, decides whether a PID check is trusted

A PID check answers only for the PID namespace of the caller. The lock records the owner's process space. On linux
that is the kernel boot ID and the PID namespace inode, which differ between WSL distributions, containers, boots and
Windows. On win32 and darwin it is the host and the boot instant (`os.uptime`), with 120 s tolerance for clock
corrections. An error in that tolerance is always on the safe side: a false mismatch refuses, and a false match needs
the same platform, host name and boot within two minutes. Platforms without such an identity, and a caller that cannot
read its own, never reclaim by liveness. Only `ESRCH` in the same space proves a dead owner. EPERM or any other
error counts as uncertain.

## F-D2 No timeout takeover

The 10-minute age rule is removed. A live holder can block longer than any bound, for example a suspended terminal, a
debugger or a stalled network drive. The owner's request rules out entry by timeout alone. A lock that cannot be
verified now needs a person to confirm and remove it, and the error says exactly how. The cost is that a lock left by a
crash in another process space, or by an older Kordrun build, stays until it is removed by hand. That is accepted.

## F-D3 Older and malformed lock records

Schema 1 locks (host and PID, written by the PR #10 candidates before this round), unparseable or partly written
locks, and records without a usable PID or `process_space` are never reclaimed automatically. The error reports why,
names the lock by its label, and tells the user to remove it only after confirming no Kordrun command is running on
the task in any environment that shares the checkout. No migration is needed: a lock exists only while a command
runs, and schema 1 locks were never on `main`.

## F-D4 Lock diagnostics carry a label, never a path

Messages name the lock as `<git-dir>/kordrun/locks/<name>.lock`. `<name>` is the 24-hex digest of the task path, which
is not a machine value. An invalid lock file is now `task-locked` (exit 3), like a held lock, because nothing was
changed and the recovery is the same. Other filesystem errors on the lock replace the git directory with
`<git-dir>`. A host name is never printed. The lock file itself (in git's directory, never tracked) keeps the host and
process space it needs.

## F-D5 Review D042 dispositions (repair round 1 of 2 for the F001 findings)

| Finding | Disposition | Owner |
|---|---|---|
| F1 profile paths in 038 result, 039 prompt, 040 result | **Retained, not edited.** Those files are already hashed by records 000084, 000085 and 000090. Editing them would break record verification, and the audit protocol forbids rewriting referenced evidence. The same Windows profile name already appears in more than 20 committed audit files of earlier tasks on `main`, such as `docs/tasks/2026-12-05-config-aware-startup/agents/*`. The 042 review result quotes such paths as well and is saved verbatim. Evidence that the coordinator writes for this round uses `<scratch>`, and later prompts ask workers to do the same. Reported to the owner in the outcome. | coordinator |
| F2 takeover window (two simultaneous takeovers; failed hard-link put-back) | **Fix.** Serialize takeovers with an exclusive claim file `<name>.lock.takeover`. Under the claim, re-read the lock, unlink it only when its bytes still match the judged stale record, then create our lock (`wx`). The lock is never renamed away, so no put-back is needed. An existing claim refuses with `task-locked`. The recovery text names the claim file too. | W-impl-a, W-tests, W-docs |
| F3 Windows process-isolated containers sharing the host name; WSL1 unverified | **Document as known limits.** win32 has no PID-namespace identity that Node exposes without starting a process. WSL1 is not available here. The contract qualifies the "container" claim. | W-docs |
| F4 contract bullet glued to the next bullet; broken `../tasks/` link | **Fix.** | W-docs |
| F5 host-name substring check, dead-PID reuse in expected takeovers, OV-25a reason not asserted | **Fix.** The host-name check matches only outside the fixed message template, or the test uses a faked host. Expected-success takeovers use the deterministic `KILL_OUTCOME` preload. OV-25a asserts the "another process space" reason. | W-tests |
| F6a own PID equals the recorded PID | **Not changed.** It fails safe (refuses), a reused PID is rare, and treating it as stale would be wrong if a future caller ever nested `withTaskLock` in one process. | — |
| F6b how to find `<git-dir>` | **Fix.** The recovery text adds "(`git rev-parse --git-dir`)". | W-impl-a |

## F-D6 Closure review D046 dispositions

D046: no blocker. D042 F2, F3, F4, F5 and F6b are closed. The reviewer accepts F1 retained and F6a unchanged. Repair
round 1 of 2 was the only round used.

| Finding | Disposition |
|---|---|
| N1 profile path in the 044 result | **Retained** under F-D5: the file is already hashed by record 000098. |
| N2 `plugin/docs/WORKFLOW.md` lists "container" among foreign process spaces without the F3 qualifier | **Accepted as worded, no change.** The sentence gives examples of a foreign space, and a container with its own PID namespace (linux) is one. The same-host Windows container and WSL1 limits are stated in the contract §15 and the roadmap, which are authoritative. Not changing it keeps the S2 snapshot, and its full checks, final. |
| Remaining risk: manual removal during an automatic takeover; schema 1 writers from earlier PR #10 candidates ignore claims | **Accepted and documented** (recovery text; F-D3). |
