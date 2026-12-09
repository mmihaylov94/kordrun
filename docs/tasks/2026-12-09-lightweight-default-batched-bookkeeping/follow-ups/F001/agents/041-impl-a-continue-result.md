# D041 result: port claims and Windows CI shards (W-impl-a, continued)

Status: completed, with two acceptance points not fully met (stated by the worker below). Verbatim final report returned
by runtime a47246cf4f36dc9d4. Telemetry from the task notification: 90269 subagent tokens, 114 tool uses, 4578639 ms
(cumulative for the runtime across D039 and D041).

---

F2 and F7 are done and checked locally, with no commits or pushes. Two acceptance points are not fully met. Under `--test-concurrency=8`, only 1 of the 3 runs in the live tree passed. The longest Windows shard is expected to take about 7 minutes, not 5-6.

**Files changed**
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs`: new port allocation in `freePort()`; signature kept.
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.test.mjs` and `c:\Users\mmiha\Programming\kordrun\tools\workflow\collector-lifecycle.test.mjs`: only their `freePort()` changed; it now calls the shared one in the fixtures.
- `c:\Users\mmiha\Programming\kordrun\scripts\test-shards.mjs` (new): the shard assignment and the shard script.
- `c:\Users\mmiha\Programming\kordrun\package.json`:
  - `tests/verify-run-race.test.mjs` added after `tests/verify-run.test.mjs`.
  - New `test:shards` (the check) and `test:shard` (runs one shard).
  - `check` is now `npm run validate && npm run test:shards && npm test`.
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
- `c:\Users\mmiha\Programming\kordrun\AGENTS.md`: delivery note only.
- `c:\Users\mmiha\Programming\kordrun\docs\CI.md`: new "Job layout" section and an update to the readiness paragraph.

**Port allocation design (F2)**
- Ports come from 20000-29999. That is below both OS ranges for temporary ports (Windows 49152-65535, Linux 32768-60999), and 4319/4320 are never handed out.
- Each port is claimed by exclusively creating `<os.tmpdir>/kordrun-test-port-claims/<port>.claim`, which holds the claiming process's PID.
- A claim whose PID is dead is taken over under an exclusive `<port>.reclaim` lock, and only if its contents have not changed. A claim file that cannot be read is treated as abandoned after 60 s.
- Each claimed port is then test-bound on 127.0.0.1; if that fails, the claim is dropped and the next port is tried.
- Claims are released when the process exits, and only if the file still holds this process's claim.

**Your port 21890 question:** it was not a real conflict.
- `netsh interface ipv4 show excludedportrange protocol=tcp` shows 2869, 5357 and 50000-53878, so no Windows exclusion overlaps 20000-29999.
- No test binds a fixed port in that range. The other listeners use port 0, which lands in the temporary range.
- The report said "Port 21890 is held by another process", which the collector says when the port is in use but nothing answers `/health` within 1 s plus 3 s. A second collector on the same port would have produced "Another Dayflow receiver answers" instead, and that never appeared.
- So the most likely cause is the test's own collector being too busy to answer. No address-in-use error appeared in any run.

**Earlier checks of the claims:** 8 worker processes claimed 320 ports, all unique. A range filled with dead-PID claims was taken over correctly, with no locks left behind. No claim files were left after the runs.

**Parallel-run results.** All runs used `--test-concurrency=8` on Windows and the same 14 files (12 test files under `tests/` plus the two collector suites), 361 tests each.

| Where | Run | Failures | Cause |
|---|---|---|---|
| Live tree | 1 | 2 | `/health` returned null |
| Live tree | 2 | 2 | 1 null `/health`; 1 CRLF release-identity test |
| Live tree | 3 | 0 | |
| Frozen copy, new code | new1, new2 | 1 each | `/health` returned null |
| Frozen copy, HEAD code | base1, base2, base3 | 0, 0, 3 | the same null-`/health` tests, plus an AC-10 upgrade-order assertion |

- The CRLF failure builds the release twice from the working tree and compares them. I was editing `package.json` and `scripts/test-shards.mjs` during that run, and other agents are editing release files, so the tree changed between the two builds. That is why I repeated the runs on frozen copies with no other agents' edits.
- HEAD fails in the same tests (AC-07 repeated init, AC-13 stop-failed) with the same message, so these failures predate the change. They come from the test helper's 5 s `/health` timeout under heavy load.
- The criterion "the affected suites pass repeatedly" is therefore not met by either version under concurrency 8. Fixing that would mean changing those health timeouts, which is outside F2.

**Shard assignment (F7)**
`npm run test:shards` passes: package.json's 58 test files are each assigned exactly once. Sums are measured Windows per-file times from run 48299003164. Expected wall time is roughly the larger of the longest file and a third of the sum.

| Shard | Files | Sum | Longest file | Expected wall |
|---|---|---|---|---|
| 1 | 13 | 777.1 s | `config-runtime.test.mjs`, 376.8 s | about 377 s |
| 2 | 18 | 777.0 s | `override-runtime.test.mjs`, 318.9 s | about 319 s |
| 3 | 13 | 777.2 s | `profile-record.test.mjs`, 278.1 s | about 278 s |
| 4 (validator + packaging) | 14 | 777.0 s | `verify-run.test.mjs`, 210.5 s | about 259 s |

- Two weights are estimates: `kordrun-repair` (120 s, no matching times in the log) and the new `verify-run-race` (30 s).
- Shard 1 cannot go below about 6.3 minutes because `tests/config-runtime.test.mjs` runs its tests one after another; with setup the job takes about 7 minutes. Getting to 5-6 minutes would mean splitting that file, which I don't own.

**Workflow**
- The Linux job is unchanged in substance: same name, `npm run check` (which now includes the shard check), both packaging steps, 30-minute timeout.
- "Windows tests (shard N of 4)" are four parallel jobs on windows-2025 with a 15-minute timeout. Each runs `npm run test:shard -- N --result ...`. Shard 4 also runs both packaging steps, records them, and every shard uploads its result with upload-artifact pinned at `cf430e03…`.
- "Workflow tooling checks (Windows)" runs on Linux with `needs` and `if: always()`. It fails unless every shard succeeded. It then downloads the results with download-artifact pinned at `90008…` and fails unless they cover the test list exactly once.
- Triggers, concurrency group and existing action pins are unchanged.

**Fix found during this round:** `tests/package.test.mjs` refuses to run outside npm. My first version ran the shard script directly, so shard 1 would always have failed in CI. Shards now run through npm, and running the script directly stops with a usage error (exit 2).

**Local validation**
- `npm run validate` and the shard check pass.
- `tests/config-contract.test.mjs` passes 18/18.
- The workflow YAML and package.json parse.
- Kordrun's CI scanner reads the Linux and shard names. It reports the Windows aggregate job as `job-condition` because of `if: always()`, and accepts a decision with `fact: "job:windows"`.
- I checked that the usage error and argument passing work.
- The aggregate check catches a missing shard, failed tests, unfinished packaging and a file covered twice.

**Not done or not validated**
- Nothing in GitHub Actions has run: the shard jobs, artifact upload and download, `needs` result, `if: always()`, and real Windows shard timings.
- The artifact actions' inputs at the pinned commits were checked only against their `action.yml` files.
- I did not run a full shard end to end locally through npm.
- The collector-lifecycle real run needs `DAYFLOW_REAL_LIFECYCLE=1`, which was not set.
- Kordrun's own CI decisions file still needs the `job:windows` decision. It lives under `docs/tasks/`, which I may not edit.
- AGENTS.md asks for CLAUDE.md to be kept in step with it, but CLAUDE.md is outside my ownership and I left it unchanged.
- **Cancelled runs:** a run cancelled by the concurrency group still runs the aggregate job, which then fails on the outdated commit. That follows from the requested `if: always()`.

Run logs are in `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\`: `ports-summary2.txt` (live tree) and `compare-summary.txt` (frozen copies).
