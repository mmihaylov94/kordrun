# Full local checks: code-final snapshot S4 and the final content

Runner: the coordinator (the single check runner), 2026-12-06. Command: `npm run check` (validator, then the full
`npm test` file list). Linux runs used a fresh `--no-local` WSL clone at `1a044c8` with the snapshot's tracked and
untracked files (task directory excluded) extracted over it, and Node 22.23.5 through `mise exec`. Windows runs used the
working tree with Node 26.13.1. Logs stayed in the session scratch directory; counts are copied from the TAP and spec
summaries.

## Content identity

| Snapshot | Fingerprint | Manifest | Note |
|---|---|---|---|
| S4 (code-final) | `7a6c4659…81e43111` | evidence/011-content.json | frozen for review round 3 and the S4 live runs |
| S5 | `bb2fde9d1584e98c704735a8269bdc48c01136c17af080a65cde3e95177b7a22` | evidence/016-content.json | differs from S4 only in AGENTS.md, CLAUDE.md, README.md, docs/CONFIG_LOADER.md, docs/USER_WORKFLOWS.md, docs/WORKFLOW_CONFIG_CONTRACT.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/workflow-config/VALIDATION_CASES.md, plugin/docs/WORKFLOW.md and the task, bug and follow-up SKILL.md files (D-09) |
| Final | `3d1f545625249ad8c021900ea31fa2bb59529f9959f677b04c85e5d895ec67d2` | evidence/017-content.json | differs from S5 only in docs/WORKFLOW_CONFIG_CONTRACT.md, docs/WORKFLOW_PLATFORM_ROADMAP.md and docs/workflow-config/VALIDATION_CASES.md (D-10) |

The WSL copy of the final content computes fingerprint `161f1137…c37c2`. Its per-file manifest equals
evidence/017-content.json in all 127 SHA-256 values. The only differences are the `mode` of nine scripts that git
tracks as executable (`scripts/plugin-package.mjs` and `tools/workflow/{agent-audit,audit-report,collector,fingerprint,
plugin-runtime,start-task,task-record,validate}.mjs`), which a Windows checkout cannot represent. The content tested
on Linux is therefore byte-identical to the final content.

## Results

| Run | Content | Start (UTC) | Result |
|---|---|---|---|
| WSL Linux | S4 | 19:52:40 | exit 0: 1240 tests, 1203 pass, 0 fail, 37 skipped |
| WSL Linux | S5 | after 20:22 | exit 0: 1240 tests, 1203 pass, 0 fail, 37 skipped |
| Windows | S5 (the D-10 doc edits landed during the run) | 20:22:46 | exit 1: 1259 tests, 1220 pass, **1 fail**, 38 skipped. The failure was `tests/package.test.mjs` "private archive installs offline…": `spawnSync … ETIMEDOUT` on its 60 s `npm pack` call while two live Claude sessions and a WSL full check ran on the same machine. Superseded by the idle rerun below; not counted as a pass |
| WSL Linux | final | 20:40:14 | exit 0: 1240 tests, 1203 pass, 0 fail, 37 skipped |
| Windows | final, fingerprint `3d1f5456…` printed before and after the run | 20:52:57 | exit 0: 1259 tests, 1221 pass, 0 fail, 38 skipped |

Skipped on Linux (37): 19 opt-in Dayflow checkout tests (no `KORDRUN_DAYFLOW_CHECKOUT`), 13 PowerShell 7 probes
(`pwsh` unavailable), and 5 Windows-only cases (an exclusive file handle, case-insensitive paths, the executable search
order including the current directory, drive-less roots, case-insensitive aliases).
Skipped on Windows (38): 19 opt-in Dayflow checkout tests, 15 PowerShell 7 probes, 3 symbolic-link cases (the account
cannot create symlinks), and 1 Unix-mode case.

The opt-in Dayflow tests were run separately against the Dayflow PR commit (evidence/007: 34 of 34 on S4). They read
code and the Dayflow checkout only, and no code changed after S4. Hosted Linux and Windows results are reported in the
pull request, not here.
