# Verification — stable snapshot before repair round 1

Snapshot: content manifest evidence/001-content.json, fingerprint
7eacc0ebd95269202bdf7636a4ea1287f77a4068910224ed752444042e2bfbdb (unchanged before and after the run).
Runner: coordinator, sole check runner for this snapshot; reviewer and docs drafter were read-only.

| Command | cwd | Environment | Exit | Result | Log |
| --- | --- | --- | --- | --- | --- |
| `npm run check` (validate + `npm test`) | repository root | Windows 11, Node v26.13.1, npm 11.20.0, git 2.45.1.windows.1 | 0 | validate passed; 730 tests, 726 pass, 0 fail, 4 skipped | evidence/002-full-check.log |

The 4 skips are Windows-only: symlink cases P-10 and F-4 in the loader tests (EPERM), and the
fingerprint executable-mode and file-symlink cases in agent-audit.test.mjs.

Earlier scoped runs by the test writer on the joined writing state (agents/009-test-writer-continue-result.md)
are superseded by this full run.

Limitations: Windows only; Linux coverage comes from hosted CI on the PR head. This evidence is
invalidated for files changed by repair round 1; affected checks must run again on the next stable
snapshot.
