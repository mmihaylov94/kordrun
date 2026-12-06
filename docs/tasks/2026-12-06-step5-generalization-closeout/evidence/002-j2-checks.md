# J2 stable verification (one runner: the coordinator)

Snapshot: working tree on branch feat/2026-12-06-step5-generalization-closeout over base 1a044c8, all
writers joined (W-impl-a D016, W-impl-b D012, W-tests D015). Content manifest:
[001-content.json](001-content.json), fingerprint 4e320e5bb85e3de23569451cfbfc6e0a1ffaf16b8e4bb9100e2c3052c91fdf28
(excludes docs/tasks/). After both runs, `fingerprint --compare evidence/001-content.json` reported
unchanged (exit 0).

## Windows (local)

- Host: Windows 11, Git Bash tool, Node v26.13.1 (local default; CI uses Node 22), started 2026-12-06T17:46:33Z.
- Command: `npm run check` (validate + full npm test list incl. the nine new test files), cwd repository root.
- Result: exit 1. 1227 tests: 1188 pass, 1 fail, 38 skipped, 0 cancelled; duration 1041.9 s.
- The one failure: tests/package.test.mjs "private archive installs offline without activating hooks
  or including audit data" — `spawnSync node ETIMEDOUT` on its 60 s per-npm-call timeout while the
  WSL Linux full suite ran concurrently on the same machine.
- Scoped rerun of that test alone on the unchanged snapshot: `npm run test:package` exit 0, 1/1 pass,
  5.1 s (real 6.4 s). Classified as an environmental timeout under concurrent load, not a product
  failure; hosted Windows CI on the PR head is the authoritative confirmation.
- Skips include the opt-in Dayflow tests (KORDRUN_DAYFLOW_CHECKOUT unset), opt-in real-scheduler
  lifecycle tests and the file-symlink case (EPERM on this host).

## Linux (local WSL)

- Host: WSL2 Ubuntu (kernel 6.18.58.1-microsoft-standard-WSL2), Node v22.23.5 via mise, started
  2026-12-06T17:49:50Z, in a separate clone /tmp/kordrun-j2 at 1a044c8 overlaid with the same tracked
  and untracked non-ignored files (tar of `git ls-files -co --exclude-standard`, this task folder excluded).
- Command: `npm run check`.
- Result: exit 0. 1208 tests: 1171 pass, 0 fail, 37 skipped; duration 318.0 s.

## Artifacts built from this snapshot

- `npm run plugin:build`: digest 75aaf486201e4716c9151f7963d9268a0073ea0d9db8ee3fbdf1fb6934a175a4,
  version 0.2.0-dev.0.75aaf486201e.
- `npm run pack:local`: kordrun-0.1.0-dev.0.tgz, 114 files, sha256 312afaa039efd3ac553bb1b1ab06574e431ddd784a034031b54b75123576452b.

Logs were kept in the session scratch directory and are not committed; the counts above are copied
from their summary lines.
