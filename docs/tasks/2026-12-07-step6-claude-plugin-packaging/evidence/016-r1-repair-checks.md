# F001 repair round 1: checks on the repaired content (runner: coordinator)

Repair round 1 follows the review in follow-ups/F001/agents/023-code-reviewer-r1-result.md. Its dispositions are in
decisions.md, "Review dispositions, F001 round 1".

- D024 added Linux tests R1-d to R1-g and the `publishOps: null` usage case.
- D025 corrected the residual-window comment.
- The coordinator corrected USER_WORKFLOWS.md for N-2, N-3 and N-5.

Repaired content is snapshot F001-r1: evidence/016-content-f001-r1.json, fingerprint
587682d5754b57adc960c268f911bb9b32f9e7099f0115124381a2b7bd024b6f. Its blobs are `scripts/plugin-package.mjs` c8fe856
(a comment change from afed73b) and `tests/plugin-install.test.mjs` 1b18cf4.

Correction to evidence/015, which is kept as reviewed: the residual POSIX window runs from the claim `mkdirSync` to the
rename, not only from the identity check to the rename (review N-1).

## New tests

| Test | Hook (through `publishOps`) | Asserts |
| --- | --- | --- |
| R1-d (Linux) | `mkdirSync` creates the real claim, then writes a file into it | `install-collision`; the claim keeps its inode and holds exactly that file; staging kept and named; no absolute path |
| R1-e (Linux) | `renameSync` writes a file into `skills/kordrun`, then delegates to the real rename | `install-collision`; the claim is left with only that file; staging kept, verified and named |
| R1-f (Linux) | `renameSync` throws `EXDEV` | the raw error propagates (no typed reason); the installer's empty claim is removed; staging kept and verified |
| R1-g (Linux) | `mkdirSync` throws `EACCES` | rethrown untyped; nothing at `skills/kordrun`; staging kept |
| R1 usage | `publishOps: null` added | refused as `usage` |

## Results

| Run | Host and environment | Content | Command | Result |
| --- | --- | --- | --- | --- |
| GREEN focused, Windows | Windows 11, Node v26.13.1, working tree | F001-r1 | `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs` | exit 0; 90 tests, 83 passed, 0 failed, 7 skipped (m6, R1-a, R1-b, R1-d to R1-g: all Linux-only); fingerprint 587682d5… after the run |
| GREEN focused, Linux | WSL2 Ubuntu, non-root (uid 1000), ext4 `/tmp` clone of 85bea28 with the 3 changed files copied in (blobs c8fe856, 1b18cf4), Node v22.23.5 | F001-r1 | same | exit 0; 90 tests, 89 passed, 0 failed, 1 skipped (R1-c); all R1 Linux tests passed |
| Package, both hosts | as above | F001-r1 | `npm exec --offline -- node --test tests/package.test.mjs` | exit 0 on both; 1 test, 1 passed |
| Validate, both hosts | as above | F001-r1 | `npm run validate` | exit 0 on both |
| RED, Linux | as GREEN, Linux | 85bea28 script + F001-r1 tests | `node --test --test-name-pattern=R1 tests/plugin-install.test.mjs` | exit 1; 8 tests, 0 passed, 7 failed (all except the win32-only R1-c, skipped) |
| Narrowing mutant, Linux | same | the POSIX branch replaced by an existence re-check plus a plain rename | same | exit 1; R1-a and usage passed; R1-b, R1-d, R1-e, R1-f and R1-g failed |
| Cleanup mutant, Linux | same | the claim cleanup `if (ours()) rmdirSync(target);` removed | same | exit 1; only R1-f failed |

W-test also reported that two more mutants in its own WSL clone fail a test: dropping the EEXIST/ENOTEMPTY →
`install-collision` mapping fails R1-e, and typing every claim error as a collision fails R1-g
(follow-ups/F001/agents/024-test-writer-r1-repair-result.md). The coordinator did not rerun those two.

## Remaining test gap

No test isolates the check before the rename that the claim is still the installer's own empty folder
(`if (!ours()) collision();`). Removing it passes every test. Content written into the claim also makes the real
rename fail with ENOTEMPTY, which gives the same `install-collision` one step later. A claim swapped for another empty
folder can only be arranged inside `renameSync`, which is after the check and is the documented residual. The check is
kept as defense in depth (decisions.md, C-10).

## Artifact identity

Rebuilt from F001-r1 with `build` and checked with `verify`:

| Host | version | source_hash | files | install_record_sha256 |
| --- | --- | --- | --- | --- |
| Windows 11, Node v26.13.1 | 0.2.0-dev.0.d2f83c14b7b2 | d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86 | 42 | 333c1e68559ebc2e86baef3b86e0f53b6bb937320182f6af1ff22fbe8aadad85 |
| WSL2 Ubuntu, Node v22.23.5 | 0.2.0-dev.0.d2f83c14b7b2 | d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86 | 42 | 333c1e68559ebc2e86baef3b86e0f53b6bb937320182f6af1ff22fbe8aadad85 |

Unchanged from the live-accepted candidate.

Not run locally on F001 content: the full `npm run check`. The hosted Linux and Windows checks on the pushed head run the
full suite and are reported in the pull request.

Logs stayed in the ignored scratch directory; these lines are copied from them.
