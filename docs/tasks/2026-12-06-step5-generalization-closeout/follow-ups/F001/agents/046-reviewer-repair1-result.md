# D046: F001 repair round 1 checked against my D042 findings

**Verdict: no blocker.** Findings F2 to F5 and F6b are closed. I accept the decision to keep F1 and to leave F6a unchanged. I found two new minor items.

I had no shell, so I ran no tests. The 31/31 result on Windows is agent 044's report; my conclusions come from reading the code.

## D042 findings

**F1, your user name in the audit: kept by decision. I agree with the reasoning.**
- Those files are hashed by audit records, so rewriting them would break verification. The same profile name is already public in earlier audits on `main`, so keeping it adds little exposure.
- One gap: the promised prevention didn't fully hold. `follow-ups/F001/agents/044-test-writer-repair1-result.md:44` adds a new instance, `c:\Users\…\kordrun\tests\…` (see N1).

**F2, the takeover gap: closed.** (`c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs:1047-1081`)
- **Only one writer can take over.** A takeover needs the `wx` claim. A second claimant refuses with "another Kordrun command is taking over this lock" (`:1051-1058`).
- **A live lock is never removed.**
  - Under the claim, the stale lock is unlinked only if its bytes still equal the text that was judged stale (`:1060`).
  - Every lock carries a random token, so its bytes can't repeat.
  - Nobody else removes another process's lock except a person removing it by hand.
- **A newcomer can't cause a double entry.** If a new writer creates a lock in the gap between the unlink and our create, our create fails and we refuse (`:1062`). So at most one writer enters.
- **Nothing has to be put back.** The lock is never renamed away, which removes the old hard-link failure.
- **A late contender refuses.** If C judged the lock stale earlier but claims only after B has finished, C sees different bytes and refuses.
- **Claims are released safely.** The claim is released in `finally`, and only while it still holds the claimant's own bytes (`:1064`).
- **A killed claimant behaves as documented:**
  - Killed before the unlink: the stale lock and the claim remain, later takeovers refuse, and the recovery text names both files.
  - Killed after the unlink: the lock is free, so the next writer acquires it normally.
  - Killed after creating its own lock: the next writer refuses on the claim until someone removes both files by hand.
- **Other errors:** an unlink or create error is redacted, and the claim is still released.

**F3, two process-space cases: closed by documentation.**
- `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md:381` and `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md:73` now list both limits: a process-isolated Windows container that shares the host name, and WSL1 being unverified.
- They also say the "container" claim holds only where the PID namespace or boot ID differs, which matches the code.

**F4, contract formatting and link: closed.**
- The two bullets are separate again (`WORKFLOW_CONFIG_CONTRACT.md:381` and `:382`).
- The record link is now `tasks/…/follow-ups/F001/`, which is correct from `docs/`.
- The roadmap link (`tasks/…`, from `docs/`) and the VALIDATION_CASES link (`../tasks/…/F001/evidence/`, from `docs/workflow-config/`) are both correct.

**F5, test flake risks: closed.**
- **Fake host name, scoped to the lock tests.**
  - `useFakeHost` adds a preload through `NODE_OPTIONS`, plus `KORDRUN_TEST_HOSTNAME`, to that project's own environment object (`c:\Users\mmiha\Programming\kordrun\tests\override-runtime.test.mjs:700-707`).
  - Each test creates a fresh project, and `p.run` spreads that object into each child (`c:\Users\mmiha\Programming\kordrun\tests\runtime-fixtures.mjs:151`).
  - Only that test's runtime and its own Node children (the second writers) inherit it. Git ignores `NODE_OPTIONS`, and `process.env` of the test runner is never changed.
  - `os.hostname` is used only by `lockProcessSpace` in the tools, so faking it changes nothing else.
  - Node 22 or later (the engines field, and CI's `node-version: '22'`) accepts `--import` in `NODE_OPTIONS`.
  - The forbidden token is now a unique canary (`:692`, `:639`), so it can't collide with the message's fixed words.
- **Expected takeovers are deterministic.**
  - They use `killOutcome`, a forced ESRCH for the test runner's own live PID (`:712-715`).
  - That covers OV-24 (`:791`, `:824`), OV-28a and OV-28b.
  - OV-22 forces ESRCH for the killed writer's recorded PID (`:545-546`).
  - `deadPid` remains only in refusal cases, which refuse before any process check.
- **OV-25a reason:** it now asserts "another process space".
- **OV-28b** reproduces the two-contender race deterministically. A hook on `unlinkSync` starts the second contender inside the first one's claim window. Agent 044 reports it fails on the old takeover code.

**F6a, own PID equal to the recorded PID: kept by decision. I accept it,** since that case fails safe.

**F6b, how to find `<git-dir>`: closed.**
- The message now ends "<git-dir> is the output of git rev-parse --git-dir" and names `<label>.takeover` (`task-record.mjs:983-984`).
- The tests assert this (`override-runtime.test.mjs:635-636`).
- The docs match: contract `:381`, `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:143-146` and `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md:171-175`.

## New findings (both minor)

**N1. A new profile path in the audit (owner: coordinator).** `044-test-writer-repair1-result.md:44` contains the repository path with your profile name. If that file is not yet hashed, shorten it before recording.

**N2. Plugin docs lack the container qualifier (owner: docs).** `plugin/docs/WORKFLOW.md:141` still lists "container" under foreign process spaces without the F3 qualifier. The contract is the authoritative text, so this is a wording gap only.

**Remaining risk, already accepted and documented:**
- Removing a lock by hand during an automatic takeover could let two writers in. The recovery text already says to remove it only when no command is running.
- Mixed runtime versions are not guarded: an older PR #10 candidate that writes schema 1 locks ignores claims. F-D3 notes those builds never reached `main`.

The full checks on S2, Windows and WSL, are still to run.
