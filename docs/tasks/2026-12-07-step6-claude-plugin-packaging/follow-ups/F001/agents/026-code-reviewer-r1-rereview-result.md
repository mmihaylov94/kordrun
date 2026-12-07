<!-- Coordinator note: the code reviewer's final report for D026 (F001 re-review after repair round 1), as returned. -->

**D026 re-review: F001 repair round 1**

Every accepted finding is resolved. I found no blockers and no important findings. Two small inaccuracies remain, one in the docs and one in the decision record, plus one missing docs note; none affects safety. I have no shell in this session, so I re-ran nothing and did not recompute the fingerprint, blob ids or artifact hashes. Test results come from `evidence/016-r1-repair-checks.md` and the D024 report. I checked the current files against `review-diff-r2.patch` and they match: the script is unchanged except for the comment.

**Accepted findings**

- **I-1 is resolved**, except the one gap accepted in C-10. The four new Linux tests reach the post-claim code through `publishOps`, and each asserts what it claims:
  - **R1-d** (`tests/plugin-install.test.mjs:1386`): content written into the claim at `mkdirSync` is refused at `scripts/plugin-package.mjs:167`. The test checks that the claim keeps its identity and holds exactly the written file, and that the staging folder is kept, verified and named.
  - **R1-e** (`:1413`): content written just before the move makes the real rename fail with ENOTEMPTY. The code at `:170-171` leaves the claim and maps the error to `install-collision`.
  - **R1-f** (`:1439`): a simulated EXDEV failure. Inside the seam the test first asserts the claim exists and is empty, so "claim removed" is a real check. The error comes back untyped (`code === 'EXDEV'`, no reason), `skills` is empty and the staging folder is kept.
  - **R1-g** (`:1465`): a claim `mkdirSync` failing with EACCES is rethrown untyped, nothing is at the target and the staging folder is kept.
  - **Deterministic:** all four run synchronously with no timers, and skip on win32 with a reason.
  - **Mutants:** the cleanup mutant fails only R1-f, and the narrowing mutant fails R1-b and R1-d to R1-g (`016:36-37`). D024 also reports that the mapping mutant fails R1-e and the "every claim error is a collision" mutant fails R1-g; the coordinator did not rerun those two.
- **N-1 is resolved.** The comment at `scripts/plugin-package.mjs:156` now says "between creating its claim and the rename". `docs/USER_WORKFLOWS.md:133` says "between its creation and the move". The correction to evidence/015 is recorded at `016:14-15`.
- **N-2 is mostly resolved.** The table row (`USER_WORKFLOWS.md:91`) and `:128-129` are correct. See D-1 for the one sentence that is not.
- **N-3 is resolved** (`:124-125`).
- **N-5 is resolved** (`:130-132`).
- **N-6 is resolved** (`tests/plugin-install.test.mjs:1358`).

**Rejection and accepted gap**

- **N-4 rejection: reasonable.** On Windows, a failing `lstatOrNull` ends as `unexpected`. `formatError` (`scripts/plugin-package.mjs:444-448`) prints only the error code and operation, never a path. A missing target returns null, so retrying for a scanner is unaffected.
- **C-10 acceptance: reasonable,** with one inaccurate rationale (D-2). The `ours()` check at `:167` cannot be isolated through the seam without adding a new seam just for that check, which is not worth it.

**Nits (none block delivery)**

- **D-1. The docs intro calls a non-empty folder empty.** `docs/USER_WORKFLOWS.md:79-80` says the installer can leave behind "the empty folder it created for itself", pointing to "Concurrent installs". In that case the claim is left only because another process wrote into it, so it is not empty. `:128-129` and decisions.md N-2 say so. Suggested wording: "the folder it created for itself, with whatever another process wrote into it".
- **D-2. The C-10 rationale overstates things.** `decisions.md:139-141` says removing the check "changes no outcome", and `016:47-48` says a swap can only happen after the check. In a real race (not through the seam), another empty folder swapped in between recording the claim's identity (`:163`) and the check (`:167`) is refused by that check, but would be replaced without it. So the check also shrinks the documented residual window, which is a further reason to keep it. Accepting the gap is still correct.
- **D-3. A new leftover case is undocumented.** If an install is killed in the tiny window between the claim `mkdirSync` (`:162`) and the move (`:168`), an empty `skills/kordrun` is left. Later installs then refuse it as `not-managed` (`:259`). "Interrupted install" (`USER_WORKFLOWS.md:116-118`) mentions only the staging folder. One sentence there would cover it: an empty `skills/kordrun` left by an interrupted install can be removed by hand.

**Evidence I checked**

- Focused tests passed on Windows (90 tests: 83 passed, 7 Linux-only skipped) and on WSL (89 passed, only R1-c skipped).
- The package test and `validate` passed on both hosts.
- On 85bea28, 7 of the 8 R1 tests fail; R1-c is skipped on Linux.
- The rebuilt artifact is unchanged: 0.2.0-dev.0.d2f83c14b7b2, source_hash d2f83c14…, 42 files, install_record_sha256 333c1e68… (`016:31-37,55-58`).
- The full `npm run check` was not run locally (`016:62-63`). Per AGENTS.md, delivery still needs the hosted Linux and Windows checks on the pushed head.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\decisions.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\evidence\016-r1-repair-checks.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\follow-ups\F001\review-diff-r2.patch`

D026 verdict: the F001 change is acceptable for delivery. All accepted findings are resolved and nothing blocks it. D-1 to D-3 are optional wording fixes, and delivery still needs green hosted Linux and Windows checks on the pushed head.
