# D034 result: targeted review of the CI job timeout (snapshot 5)

Status: completed. Verbatim final report returned by runtime a41957c3dd5be2c52. Telemetry from the task notification:
290463 subagent tokens, 9 tool uses, 57897 ms.

---

The timeout change from 15 to 30 minutes is sound: it is the only workflow edit, the required checks are untouched, nothing depends on the old value, and raising the limit is justified instead of rerunning. My verdict is a conditional pass. I found no blocker or major issue, only two advisory points. I ran no checks.

**The change is the only edit**
- `evidence/009-manifest-delta.json` lists one changed file, `.github/workflows/workflow-tools.yml`.
- The workflow now reads `timeout-minutes: 30` at line 23.
- I couldn't diff against the committed HEAD with read-only tools. Instead I compared the file with its verbatim copy in `tests/ci-inventory.test.mjs:20-49`. The trigger, concurrency, permissions, job name and matrix all match. The two extra steps (plugin artifact and release tarball) predate this task, as that file's comment says.

**Required checks are untouched**
- **Names:** "Workflow tooling checks (Linux)" and "(Windows)" (`workflow-tools.yml:20-21`).
- **Triggers:** `pull_request` to `main` with opened, synchronize and reopened, plus `workflow_dispatch` (`:3-8`).
- **Matrix:** `ubuntu-24.04` and `windows-2025`, `fail-fast: false` (`:24-31`).
- **Permissions and concurrency:** unchanged.
- The ci-readiness inventory reads workflow names, triggers and matrix check names from this file, never `timeout-minutes`, so the derived required set is the same.

**Nothing depends on the old value**
- **Tests:** the `timeout-minutes: 15` lines in `tests/ci-inventory.test.mjs:43` and `:184` belong to frozen fixture copies of this workflow and of Dayflow's. No test compares them with the live file.
- **Validator:** `tools/workflow/validate.mjs:105` only checks that the workflow file exists.
- **Package checks:** `tests/package.test.mjs:31` only checks that the file is included.
- **Step 7 scripts:** `scripts/acceptance/*` contain no CI job timeout.
- **Other 15-minute values** are unrelated: progress thresholds, the manual CI poll guidance, and `ci wait`'s minimum interval of 15 seconds.

**Raising the limit is justified**
- `evidence/008-ci-windows-timeout.md` shows the Windows job at 13m46s, 14m11s and 14m00s on earlier heads, then cancelled at 15m12s on `5c6393a`. No test had failed; the last line was `ok 1237`.
- That is steady growth against a fixed limit, not a one-off. The rerun exception exists only for the collector port race, and a rerun here would very likely time out again.
- The step 7 outcome already said the timeout or the suite split would have to change.
- The job limit bounds resources, not test results, so raising it doesn't weaken a check. It is still a CI configuration change inside the PR, so it should be named in the PR description and the final report.

**Advisory points**
1. **The default `ci wait` limit is now tight.** Its default timeout is 30 minutes (`tools/workflow/ci-wait.mjs:121`), the same as the new job limit. With queue time, a slow Windows job could outlast a default wait and produce a `timeout` outcome that only checkpoints. For this repository, consider passing `--timeout-minutes 45`. The manual fallback's 15-minute checkpoint (`plugin/skills/ci/SKILL.md:116`) will also trip routinely, but it only checkpoints and is not a gate.
2. **The Windows suite is close to 15 minutes and growing.** A suite split or a parallelism review should be a follow-up open item rather than further raises. Recording the Windows job time on each hosted run would show the trend.

**Gate verdict: pass, if all of these hold**
1. D033's scoped check on snapshot 5 (20e82f53…) passes: validate, ci-inventory, package, plugin and plugin-install.
2. Both required hosted checks report success on the new head: "Workflow tooling checks (Linux)" and "Workflow tooling checks (Windows)". A rerun of that head counts only if it is for the documented collector port race and is recorded with its reason.
3. The D030 condition from my snapshot 4 verdict still holds. Snapshot 5 changes only the workflow file, so D030's Windows `npm run check` on snapshot 4 still covers the code. I haven't received that result.
4. The audit and final report keep these open items:
   - the collector port race;
   - the live Dayflow pilot still to be done;
   - the timeout change, disclosed as a CI configuration change, with the Windows suite's growth as a follow-up.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\validate.mjs`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-09-lightweight-default-batched-bookkeeping\evidence\008-ci-windows-timeout.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-09-lightweight-default-batched-bookkeeping\evidence\009-manifest-delta.json`

---

Coordinator note: D030 (Windows `npm run check` on snapshot 4) had already completed with exit 0, 0 failures
(agents/030-check-runner-s4-result.md); the D034 prompt did not restate it.
