# Evidence 010: first acceptance attempt on S3 (0d6df93), build and Windows service run

The coordinator ran `scripts/acceptance/step7-tarball.mjs` for the first time. Logs and results (local only, not
committed): the coordinator's scratch folders `acc-build`, `acc-win`, `acc-win2`, `acc-win3`.

## Build (fresh clones of 0d6df93): 10 of 10 passed in 79 s

| Variant | Version | release_hash | Collector |
| --- | --- | --- | --- |
| T1 (`base`) | `0.3.0-dev.0.r94e3f372c6af` | `94e3f372c6af5b0b9d7752520f39e63a27e9b963881cb52b28e625e46eaf7676` | `1.1.0+9de50c64cfcd` |
| T1 from a CRLF clone | same | same (AC-02) | same |
| T2 | `0.3.0-dev.1.r79921c35b23b` | `79921c35…94bf` | `1.1.0+286499e55061` |
| T3 (collector exits at startup) | `0.3.0-dev.2.r56dc951cc18b` | `56dc951c…45f7` | `1.1.0+fd78c3bd0b6b` |
| T4 (audit layout 2) | `0.3.0-dev.3.r6c341a2b197f` | `6c341a2b…573b` | `1.1.0+9de50c64cfcd` |

T1 tarball sha256 `2c8c90e437983ecb886ed5416caeee0e9a3d8388f894bbd613d3ef0af87e7aab`, 181 files. No packed file names a
clone, the checkout or the user's home.

## Windows service run: 27 passed, 5 failed (three runs, the same five each time)

Real isolated `DayflowTest-<id>` tasks on free ports (59248, 64013 and others; never 4319 or 4320). The isolation
snapshot (the live `DayflowTokenCollector` task XML, the live collector folder and store, `~/.claude/skills/kordrun` and
`~/.claude/settings.json`) was identical before and after every run.

Passed with the real service: init, repeated init (same collector instance), status, doctor, service status, project
registration, update to T2 (new instance at the T2 collector version, plugin replaced, T1 retained, a second
`DayflowTest-` task untouched), an event recorded and reported after the upgrade, the failed T3 update restoring T2 with
exit 5 and the printed npm command restoring the CLI, an event after the restore, lock refusal, and remove (data,
registrations, foreign settings and the second task kept).

The five failures and their causes:

| Check | Cause | Kind |
| --- | --- | --- |
| `check-sha256`, `check-t4` | `check` runs before `init` without `--install-dir`, so the test guard (`KORDRUN_REQUIRE_OVERRIDES=1`) refuses with `guard-default-location`. The product behaves as designed. | Harness defect |
| `event-before-upgrade` | The synthetic event POST failed with `ECONNRESET` after 7 ms, on a pooled keep-alive connection the script had used 3.9 s earlier. | Harness: pooled connection |
| `rollback` | `rollback` exited 0 with a healthy collector; the script's next `/health` failed with `ECONNRESET` on a pooled socket to the T2 worker that the rollback had just stopped. The probe 1 s later answered at the T1 version. | Harness: pooled connection |
| `init-after-remove` | Follows from `rollback`: that check stopped before reinstalling the T1 CLI, so `init --tarball T1` with the T2 CLI was `tarball-release-differs`, as designed. | Consequence |

Evidence for the pooled-connection diagnosis (run 3, every `fetch` of the script logged with its error cause by a
preloaded wrapper; the repository was not changed):
- The collector log shows the T1 worker listening without a break from its start until the T2 update stopped it, and
  the restored T1 worker listening from its start until `remove`. No worker exit or restart is logged.
- The only failed requests before `remove` are the two `read ECONNRESET` above; every new connection succeeded.
- Three local replays against the real receiver (`agent-audit.mjs` `startServer`, in process, in a separate process,
  and with other client processes and a blocked client event loop between requests) did not reproduce the first reset,
  so its exact trigger is not isolated. The second one reused a socket whose server process had exited.

Disposition: decision 009.
