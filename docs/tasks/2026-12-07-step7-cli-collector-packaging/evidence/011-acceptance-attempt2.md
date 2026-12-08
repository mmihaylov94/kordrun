# Evidence 011: acceptance on S3 with the D033 and D034 harness fixes

The same tarballs as evidence 010 (build of 0d6df93; T1 `0.3.0-dev.0.r94e3f372c6af`, release_hash
`94e3f372c6af5b0b9d7752520f39e63a27e9b963881cb52b28e625e46eaf7676`). The acceptance script now holds the D033 and D034
fixes (uncommitted when these runs happened). Logs and results (local only): the coordinator's scratch folders
`acc-win4`, `acc-win5` and `acc-wsl`.

## Windows service mode (Windows 11, Node v26.13.1): 31 of 31 passed, exit 0 (run `acc-win5`)

The checks marked real-service used a real isolated `DayflowTest-<id>` scheduled task and test collector on a free port.
The isolation snapshot of the live collector, its store and the owner's Claude files was unchanged. The checks included:
- init, a repeated init with the same collector instance, status, doctor and service status
- project registration, and `check` refusing T4 once the store exists
- update to T2 with a new instance at the T2 collector version
- a synthetic event recorded and reported before the upgrade, kept after it, and a new one recorded after it
- the failed T3 update restored to T2 with exit 5, the printed npm command restoring the CLI, and an event after the
  restore
- explicit rollback to T1 with the printed command restoring the T1 CLI
- lock refusal, remove keeping the data, registrations, foreign settings and a second task, and a later init that sees
  the kept registration

The previous run (`acc-win4`, with only D033) failed only `check-t4`, which ran before the store existed.

## Portable mode (WSL2 Ubuntu, Node 22.23.5): 18 passed, 2 failed (run `acc-wsl`)

| Check | Result | Cause | Kind |
| --- | --- | --- | --- |
| `check-t4` | `check <T4> --home H --data-dir D --no-collector` exits 0 although `D/layout.json` exists (layout 1) | Product gap: with no collector component, `check` passes a null data directory to the compatibility check (tools/cli/lifecycle.mjs:1308 when installed, 1343 before init). `update` (488), `init` (609) and `rollback` (790) take the store from `state.collector`, which a plugin-only installation does not have. A plugin-only installation therefore never checks the audit store layout. | Product defect (AC-05, portable) |
| `report` | `kordrun report` refuses `--data-dir` (exit 2, usage) | The script passes a flag that `report` does not accept. | Harness defect |

On Windows with the collector the store layout check works: `check-t4` passed in `acc-win5`.

Today every release supports layout 1 only, so this gap cannot accept an incompatible store yet. It would matter when a
release changes the audit store layout (roadmap steps 11 to 13). Repair round 2 was the last one the protocol allows;
see the checkpoint that follows this evidence.
