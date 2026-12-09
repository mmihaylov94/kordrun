# D047 result: targeted closure of F001 repair round 1 (W-reviewer)

Status: completed. Verbatim final report returned by runtime a41957c3dd5be2c52. Telemetry from the task notification:
35433 subagent tokens, 10 tool uses, 141342 ms.

---

**D047 verdict: conditional pass.** All four D044 findings (m1 to m4) are fixed on 674ea91, and I found nothing new.

I have no git tool, so I read the files in the working tree. The starting git status shows changes only under `docs/tasks/`, so these files match 674ea91.

**m1 (stale-lock window): resolved.** `c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs:348-376`
- Recovery now first takes an exclusively created `evidence/verify-run.lock.break`.
- Holding it, the recoverer reads the lock again. It moves the lock aside only if it is the same lock judged stale (same token, or still invalid).
- The put-back path is gone. The break file is removed only if it is still this call's own (token check in `finally`).
- A leftover break file is removed only after a second read confirms it is the same one.
- One limit remains: two calls can judge the same leftover break file stale at the same moment. That needs a recoverer that died inside a few file operations. It is documented at `verify-run.mjs:344-346`, `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:292` and `c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md:76`. I accept it.
- `moveTaskFile` (`c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs:453-459`) is now a plain rename that refuses symlinks; the exclusive option is gone.
- One thing I checked: a live lock holder is never judged stale because the Windows process listing failed. The lock check calls `processAlive` without `tree`, so a live PID returns `true` before the listing is consulted (`c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs:209-218`).

**m2 (run-status-unknown with no override): resolved as documentation.** All four documents now say that every verify run stays refused, that there is no override, and that recovery is to restore `Get-CimInstance` after making sure the recorded command has ended:
- `WORKFLOW.md:282-284`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md:384`
- `SKILL.md:69-70`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md:551`

The nit is also fixed: `AUDIT.md:390` documents `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` as test-only.

**m3 (CI.md named a nonexistent script): resolved.** `c:\Users\mmiha\Programming\kordrun\docs\CI.md:16-17` now names `scripts/plugin-package.mjs build`/`verify` and `npm run release:pack`. No `release:check` mention is left in `docs/CI.md`.

**m4 (re-run uploads): resolved.** The upload step in `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml:181-182` now has `overwrite: true`, with a comment explaining why. The SHA pins at :175 and :220 are unchanged. Only the hosted run can show that they resolve.

**Gate verdict: conditional pass.** I ran no checks. The evidence is D043 (`npm run check` exit 0 on snapshot 1, Windows) and D045 (the focused run on snapshot 2: 32 tests, 0 fail, 4 skipped). No full `npm run check` has been recorded locally on snapshot 2, so hosted CI is the full check for this snapshot. The gate closes only when all of these hold on 674ea91:
1. "Workflow tooling checks (Linux)" succeeds.
2. "Workflow tooling checks (Windows)" succeeds. That means all four shards ran and succeeded, the upload and download steps worked on the pinned SHAs, and the aggregate step confirmed every test file ran exactly once with no failures.

**Open items to carry, never to report as passed:**
- **`/health` flake:** the AC-07 `/health` null in 1 of 4 port-suite runs (D043), and the `/health` timeouts under concurrency 8 that D046 says also occur on HEAD. If a hosted shard fails this way, a re-run is fine, but record it as an open item.
- **CI decision record:** the Kordrun CI decision for `job:windows` still needs recording under `docs/tasks/`, which is your job.
- **CLAUDE.md:** D046 notes it was not updated to match the new AGENTS.md delivery note. I checked: CLAUDE.md does not mention the 45-minute CI wait or the aggregate Windows job. Either update it or record why not.
