# D027: W-tests (resume), repair round 2

Read decisions/007-review-dispositions-round2.md. Your rows:
- B1 tests.
- n1: pin exit 5, and assert that recovery finishes.
- n2: a test for the disabled task.
- Linux `check` exit 7 in tests/package.test.mjs:186.
- Pinning the expected exit codes.

## Changes

1. **tests/package.test.mjs:186.** Pass `--no-collector` to `check` when `process.platform !== 'win32'`. On Linux, also
   assert that `check` without the flag exits 7 with `collector-unsupported-platform`.
2. **B1, tests/kordrun-repair.test.mjs:238.**
   - An install directory inside the home is accepted.
   - Add a default-shape case for init, check and remove: home H, install `H\collector`, data `H\agent-audit`.
   - Keep the refusal for an install directory that equals or contains the home, the data directory or the Claude
     directory, or that equals or contains `H\releases`, `H\installation.json` or `H\kordrun.lock`.
3. **n1.** The MA1 checkpoint tests (around lines 67-102) and the marker-folder test (around 147-165) expect exactly exit
   5, then a finished recovery. For a marker path that is not a file, expect the new refusal before any change.
   The fault test around 195-227 pins its expected exit for each fault.
4. **n2.** Add a test: after the switch disabled the task and a thrown error left the collector alive and healthy,
   recovery or restore re-enables the task.

## Timing

W-impl-collector (D026) changes the product in parallel. Write your tests now. Do not run the heavy files until I
tell you both that the S2 Windows check has finished and D026 is done. Until then, only `node --check` and the
light files are allowed.

## Rules

Edit only tests/**. Do not commit. Never kill processes by image name. Keep your turns few.

Return:
- Files changed.
- Tests mapped to findings.
- Commands and counts, when you are cleared to run.
