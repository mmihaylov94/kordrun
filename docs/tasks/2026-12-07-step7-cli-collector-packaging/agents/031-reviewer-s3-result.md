<!-- Coordinator note: Final report from W-reviewer for D031, as returned. -->

**D031 / S3 final affected review (0d6df93 against 52559bf, decision 007 and its three addenda)**

**Verdict:** Repair round 2 closes everything decision 007 asked for. I found no new blocker or major defect, and none of my findings below would make delivery wrong. Delivery could still be wrong for two reasons outside this review: a failure in the S3 `npm run check` (Windows or WSL), or the hosted Windows job running past its 15-minute timeout (MA5). The gate stays open until I have the S3 check results.

**How I reviewed:** I have no shell here, so I could not run `git diff`. I read the current files at the changed locations and assumed the product files match 0d6df93.

## Closure

| Item | Status | Evidence |
|---|---|---|
| B1 default layout | Closed | See "B1 in detail" below. |
| n1 cleanup after a healthy restore | Closed | Cleanup only warns now (collector.mjs:802-806). A marker path that is not a regular file is refused with code 1 (collector.mjs:817-826, 851-854, 948). |
| n1 marker refusal in the preflights | Closed | `refuseMarker` (lifecycle.mjs:553-564) runs at 487, 608, 789, 1209, 1302 and 1337. In `recoveryPreflight` and `initPreflight` only read-only steps run before it. I did not read the code around 789 and 1209. Tests: kordrun-repair.test.mjs:151-154 and collector-marker.test.mjs:19-46. |
| n2 disabled task left behind | Closed | collector.mjs:880-885. The real Windows scheduler reports `enabled` (collector-windows.mjs:203), so the fix also works live. Test at kordrun-repair.test.mjs:232-248. |
| n3 first-install label | Closed in code | lifecycle.mjs:685-691; tests at :200-223. The overall outcome is still `restore-failed` with exit 6, as decided. See docs finding 2. |
| n4 swapped prebuilt plugin | Closed (docs) | USER_WORKFLOWS.md:212-214. |
| n5 orphaned doc comment | Closed per D026 | I did not re-read it. |
| n6 single probe in `service start` | No change, as decided | I did not re-verify it. |
| D1 overlap wording | Closed | USER_WORKFLOWS.md:194-197; AGENT_AUDIT.md:152-155. See nit 1. |
| D2 Linux exit 7 list | Closed | USER_WORKFLOWS.md:294. |
| D3 `--ignore-scripts`, plus the printed-command addendum | Closed | USER_WORKFLOWS.md:184, 218, 235; README.md:40; roadmap row 13; the `cliInstallCommand` docblock (lifecycle.mjs:385-387). I did not read its return string or the updated test regexes. |
| D4 README file name | Closed | README.md:28 and 32. |
| D5 exit wording in AGENT_AUDIT | Closed | AGENT_AUDIT.md:146-150. It leaves out the first-install exit 6 (docs finding 2). |
| D6 restore wait wording | Closed | USER_WORKFLOWS.md:239-240; AGENT_AUDIT.md:151. |
| Linux exit 7 test | Closed in code | tests/package.test.mjs:185-192. It has not run on Linux yet (030 report), so it waits on the WSL S3 check. |
| Test pinning | Closed | Exit 5 at kordrun-repair.test.mjs:80, 114 and 186; exit 6 at :129, :200 and :218; exit 1 at :151. No "5 or 6" or "4 or 6" checks remain. |
| S2 check failures | Closed in tests | WSL package.test.mjs:186: fixed, waits on the WSL S3 run. Windows MA1 `collector-started`: now uses `waitFor`; it did not reproduce and no unhealthy restore was found. The fixture scheduler never restarts a collector, so `waitFor` would still catch one that died. Windows npm timeout: raised to 180 s. |
| m3 redaction | Closed, with a minor residual | main.mjs:66-82. See minor finding 1. |
| m8 `collector-upgrade.test.mjs:211` | Closed | :211-214 now require exit 0 and a recovered record that is not null. |
| Build-cache keying | Sound | tests/kordrun-fixtures.mjs:386-407. The key covers the Node version, every repository file (except `.git`, `node_modules`, `dist`, `docs/tasks` and `*.tgz`) and the variant definition. Entries are published atomically and each test uses a private copy. |
| Live-supervisor guard | Sound | kordrun-fixtures.mjs:654-677. Only live PIDs that this world listed are killed. |
| VALIDATION_CASES.md:422 and CONFIG_LOADER.md:40 | Consistent with decision 006 | The label is informational and HR-02 fails only when the shared defaults file changes. |
| Decision 006 | Still closed | |
| MA5 CI duration | Open | The S2 checks took 461 s on WSL and 2065 s on Windows (the Windows run was slowed by other agents' tests). Only the hosted PR run can close this. |

**B1 in detail.**
- **Default layout accepted:** with home H, install `H\collector` and data `H\agent-audit`, nothing is refused (lifecycle.mjs:566-592). The test at kordrun-repair.test.mjs:288-296 covers `init`, `check` and `remove` with that layout.
- **`init` and `check` still refuse:**
  - an install directory that equals or contains the home;
  - one that equals or contains `installation.json`, `kordrun.lock` or `releases/`, or lies inside `releases/`;
  - one that overlaps the data or Claude directory in either direction.
- **`remove` still protects:**
  - the home and its own entries, passed as protected paths (lifecycle.mjs:1037);
  - the Claude directory, checked in both directions;
  - the data directory, checked in both directions;
  - the protected-file scan (collector.mjs:1444-1467).
- **Release prune:** it deletes only `releases/<version>`, and an install directory inside `releases/` is refused at `init`.

I found no remaining path where `remove` or a prune can delete the home, the store or the releases.

## Findings, ranked

None of these makes delivery wrong.

**Minor**

1. **m3: paths with spaces are only partly redacted** (main.mjs:67). The pattern stops at the first space. A message containing `C:\Users\First Last\AppData\...` prints `<path> Last\AppData\...`, so part of the user name and path reaches the output. The output stays local. Fix: also redact up to the next quote or the end of the path segment.
2. **Docs leave out the first-install exit 6.** AGENT_AUDIT.md:149-150 says `init` exits 4 when the collector part failed. A thrown first install actually exits 6 with outcome `restore-failed`, component state `install-failed` and `kordrun recover` (lifecycle.mjs:687-691). The exit-code list in USER_WORKFLOWS calls 6 "restore failed". A first-time user who gets exit 6 finds no matching docs, though the message itself is correct.
3. **`marker-not-file` is not documented.** It is a new exit 1 refusal in every preflight and a warning in `status` and `doctor` (`doctor` exits 1), but neither USER_WORKFLOWS nor AGENT_AUDIT mentions it. The manual step does appear in `next`.

**Nits**

1. Code also refuses an install directory inside `releases/` (lifecycle.mjs:586), but the docs only say "equals or contains". The code is stricter than the docs, which is the safe direction.
2. `collector.mjs install` creates the data directory (collector.mjs:940-944) before it refuses `marker-not-file` at 946-948, so "nothing changed" is not strictly true when the module is called directly. The CLI refuses earlier, in its preflights.
3. In init's "unchanged" path (lifecycle.mjs:948), `ensureCollectorRunning` is not wrapped. A failing scheduler query in the new n2 branch would throw there. The unhealthy branch could already throw the same way.
4. Test-only:
   - The build-cache key does not include the npm version.
   - On Linux the cache sits in the shared `/tmp`.
   - The supervisor guard would still kill a PID reused while it is listed in the same world's `live.json`.

## Docs accuracy

No live acceptance or hosted CI result is claimed:
- Roadmap row 13 still says "pending: acceptance run".
- `scripts/acceptance/step7-tarball.mjs` has never been run, and the docs do not say otherwise.
- Steps 8-13 are still described as not delivered.

## Not reviewed

- The literal `git diff` output.
- The code around lifecycle.mjs:789 and 1209.
- The return string of `cliInstallCommand` and the updated `--ignore-scripts` test regexes.
- The n5 move and the n6 call.
- The S3 check results and hosted CI durations.

**Gate:** open, pending the S3 check results on Windows and WSL. The Linux `--no-collector` test and the WSL package test pass only if the WSL run is green. After that, delivery depends on the hosted MA5 duration measured on the PR.
