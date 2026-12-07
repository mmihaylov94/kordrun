# F001 evidence 006: scoped and full checks

Runner: W-tests for the scoped runs, the coordinator for the full runs. One runner at a time. `npm run check` runs the
validator, then the full `npm test` file list.

- **Linux runs** used a fresh `--no-local` WSL2 clone at `8a2146f`, with the snapshot's changed files extracted over it
  (task directory excluded), and Node 22.23.5 through `mise exec`.
- **Windows runs** used the working tree with Node v26.13.1.
- Logs stayed in the session scratch directory; counts are copied from the TAP and spec summaries.

## Snapshots

| Snapshot | Fingerprint | Manifest | Content |
|---|---|---|---|
| base | `bbde9830c5b70a3b594f43d45c51a24554ad9f82155b65157abdb803a646b824` | n/a | PR head `8a2146f` |
| S1 | `2bb2856f07a448351fa5cc3bc6b775d69c1b4cd00efac79b0588876f60b5d827` | evidence/003-content.json | D038 code, D039/D040 tests, D041 docs |
| S2 (final) | `e6a34bf012d64d7c39d203052b2974e5c80d2dad46d6c57a620520abd37a2d87` | evidence/004-content.json | Adds repair round 1: D043 code, D044 tests, D045 docs and the coordinator's OV-28 line in VALIDATION_CASES.md |

The WSL copies print a different fingerprint (S1 `ddccc17b…`, S2 `62ff1dc6…`). The per-file comparison for S1 against
evidence/003 accounts for this:
- Nine unchanged files differ only because the Windows working tree has CRLF line endings (`core.autocrlf=true`).
  Stripped of CR, each equals its committed blob.
- `task-record.mjs` differs only in the executable-mode bit.
- Every other SHA-256 value is equal.

The S2 copy was extracted the same way from the same file list (10 changed files).

## Results

| Run | Content | Result |
|---|---|---|
| W-tests, `node --test tests/override-runtime.test.mjs`, Windows | S1 | 29 tests, 29 pass, 0 fail (agents/040) |
| Coordinator, WSL Linux `npm run check`, 06:07:17 to 06:11:14 UTC | S1 | exit 0: 1245 tests, 1208 pass, 0 fail, 37 skipped |
| W-tests, `node --test tests/override-runtime.test.mjs`, Windows | S2 | 31 tests, 31 pass, 0 fail (agents/044) |
| Coordinator, WSL Linux `npm run check`, 06:27:18 to 06:29:36 UTC | S2 | **exit 0: 1247 tests, 1210 pass, 0 fail, 37 skipped** |
| Coordinator, Windows `npm run check`, 06:29:45 to 06:47:20 UTC; fingerprint `e6a34bf0…` printed before and after | S2 | **exit 0: 1266 tests, 1228 pass, 0 fail, 38 skipped** |

The skip categories are unchanged from the parent's evidence/015.
- **Linux:** the opt-in Dayflow checkout tests, the PowerShell 7 probes and Windows-only cases.
- **Windows:** the opt-in Dayflow tests, the PowerShell 7 probes, symbolic-link cases and one Unix-mode case.

The Linux runs are the first execution of the linux branches of `lockProcessSpace`, and of the faked boot ID in
OV-25a.

## Before-fix regressions (W-tests, scratch clones; not counted as passes)

- **The new tests against `8a2146f`:** 7 of 7 OV-23 to OV-27 tests fail. The race test fails because the second writer
  exits 0 and enters (agents/040).
- **The repair-round tests against a reconstruction of the D038 takeover:** OV-23 to OV-28, 9 tests, 8 fail. OV-28a
  ignores an existing claim; OV-28b has no claim window (agents/044).

## Hosted CI

Not part of this evidence. The required checks for the published head are reported on PR #10, as the closure-commit
rule requires.
