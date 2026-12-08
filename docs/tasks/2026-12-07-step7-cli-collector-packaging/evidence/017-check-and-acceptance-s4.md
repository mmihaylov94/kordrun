# Evidence 017: `npm run check` and acceptance on snapshot S4 (a20d5ff)

S4 is commit a20d5ff (repair round 3, decision 010), content fingerprint
`770372242ea38cbbf30e193e5628051760a4fed83666b7858d0b100162b9faf0` (evidence/012-content-s4.json). Logs (local only,
not committed): the coordinator's scratch files `check-win-s4.txt`, `check-wsl-s4.txt`, `acc-build-s4.txt`,
`acc-win-s4.txt`, `acc-wsl-s4.txt`.

## `npm run check` in fresh clones of a20d5ff (run at the same time on one machine)

| Platform | Node | Result | Tests | Duration |
| --- | --- | --- | --- | --- |
| WSL2 Ubuntu | 22.23.5 | exit 0 | 1510: 1470 passed, 0 failed, 40 skipped | 424 s |
| Windows 11 | v26.13.1 | exit 0 | 1529: 1484 passed, 0 failed, 45 skipped | 1397 s |

## Acceptance of the real tarballs (built from a fresh clone of a20d5ff)

Build: 10 of 10 passed (evidence/013-acceptance-build-s4.md). The accepted release:

| Field | Value |
| --- | --- |
| Tarball | `kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz` |
| Version | `0.3.0-dev.0.r1a01452ef3fa` |
| release_hash | `1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7` |
| Tarball sha256 | `58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808` (182 files) |
| Plugin | `0.2.0-dev.0.43f5913d36f0` |
| Collector | `1.1.0+9de50c64cfcd` |

A CRLF-forced clone gave the same release_hash and plugin source hash.

| Mode | Platform | Result | Results |
| --- | --- | --- | --- |
| windows-service | Windows 11, Node v26.13.1 | 31 of 31 passed, plus the isolation check | evidence/014-acceptance-windows-service-s4.md |
| portable | WSL2 Ubuntu, Node 22.23.5 | 21 of 21 passed | evidence/015-acceptance-portable-s4.md |

Each check is labelled in the results:
- `real-service`: the Windows Task Scheduler, a real isolated `DayflowTest-<id>` task and its test collector on a free
  port (never 4319 or 4320).
- `tarball`: the installed release package ran.
- `fixture`: a scripted precondition.

In portable mode the `isolation` check is labelled `real-service` by the script, but on Linux it compares only local
files; there is no service there.

What the windows-service run proved with the real service:
- A registered project in an unrelated repository recorded a synthetic event that `kordrun report` counted (1).
- After the upgrade to T2 the count was kept and a new event was counted (2).
- After the failed T3 update with automatic restore (exit 5) another event was counted (3).
- After the explicit rollback to T1 the count was still 3.
- The live collector task, its install and store, `~/.claude/skills/kordrun` and `~/.claude/settings.json` had the same
  hashes before and after.
- The collector log tail in the results shows each start and stop, with no unexpected restart.

The installed plugin runtime, not the package fallback, was used in both modes (decision 011, H1):
`runtime-start-bind` and `report` record `runtime: installed plugin`.

## Manual check (decision 011, M2a)

The installed T4 CLI's `init --no-collector` against a layout 1 store was refused with
`compat:incompatible-audit-layout` and exit 1. No home was created and the Claude directory stayed empty. The base CLI's
`init` on the same store was `installed`. Run on Windows in a temporary sandbox with the test guard
(evidence/016-manual-plugin-only-init.json).

## Not covered here

- Hosted CI on the pull request (AC-20), including whether both jobs report the same release_hash.
- Claude Code's own OTLP exporter: acceptance used synthetic events by design (clarification 001).
