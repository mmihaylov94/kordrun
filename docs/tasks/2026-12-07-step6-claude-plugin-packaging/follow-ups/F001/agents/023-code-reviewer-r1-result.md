<!-- Coordinator note: the code reviewer's final report for D023 (F001 review round 1). The resume message pointed to the prompt file, summarized it, and also asked for a closing 'D023 verdict:' line, as returned. -->

**D023 review: F001 installer race fix**

There are no blockers. The fix does what the request asks. On Linux, publication now creates `skills/kordrun` itself before moving the staged copy in. If anything is already there, or appears during staging, the install refuses with `install-collision` and leaves that folder's inode, mode and contents alone. On Windows, an existing folder is now refused at once with a typed error, instead of a raw `EPERM` after about 5 s.

I have no shell in this session, so I re-ran no checks. I also did not recompute the F001 fingerprint, the git blob ids or the artifact hashes. The test results below are the ones recorded in `evidence/015-r1-red-green.md` and the D021/D022 reports. I checked them against the code.

**Important (should fix, not blocking)**

**I-1. The safety checks after the claim have no tests.**
- **What is untested** (`scripts/plugin-package.mjs`):
  - `:163-167`: the check that the claim is still the same empty folder.
  - `:168-172`: on a failed move, the claim is removed only if still ours and empty, EEXIST/ENOTEMPTY become `install-collision` (an addition beyond the brief, D022 line 19), and other errors are rethrown.
  - `:162`: a claim `mkdirSync` that fails with something other than EEXIST.
- **Why no test catches it:** R1-a and R1-b both refuse at the claim `mkdirSync` (`:162`). So removing `:163-167` or the cleanup at `:170-171` would still pass every test.
- **Risk if left:** low. `rmdirSync` only removes empty folders, and only after the identity matches, so no data can be lost. The worst case is an empty `skills/kordrun` left behind, which later installs would refuse as `not-managed`.
- **Fix:** add four Linux tests using the existing `publishOps` seam:
  - (a) `mkdirSync` creates the folder, then writes a file into it. Expect `install-collision`, the file intact and the staging folder kept.
  - (b) `renameSync` writes a file into the destination, then moves. Expect `install-collision` and the claim left with the file.
  - (c) `renameSync` throws `{ code: 'EXDEV' }`. Expect an untyped error, `skills/kordrun` gone and the staging folder kept.
  - (d) `mkdirSync` throws `{ code: 'EACCES' }`. Expect it rethrown and nothing at the target.
- If these are not added in this round, record the deferral in the audit.

**Nits**

- **N-1. The code comment understates the remaining race window.** `scripts/plugin-package.mjs:155-156` says it is "between the identity check and the rename". It also covers the gap between the claim `mkdirSync` (`:162`) and the first `lstatIdentity` (`:163`). A substitute folder created there is recorded as the claim and then replaced. The kind of race is described correctly (someone must delete the installer's own claim first); only the timing is too narrow. The same wording is in `evidence/015-r1-red-green.md:32-33`. `docs/USER_WORKFLOWS.md:127-130` ("in the instant before the move") is acceptable. Suggested wording: "between creating its claim and the rename".
- **N-2. One edge case contradicts the docs.** `docs/USER_WORKFLOWS.md:78-79` says the only thing left behind is the staging folder, and `:90` says "the folder that appeared". If another process writes into the installer's own claim (`:167` or `:171`), the claim stays at `skills/kordrun`. The message at `scripts/plugin-package.mjs:403` then says another process created it. Leaving it is the right behavior; only the wording is off.
- **N-3. The docs name macOS, which is not tested.** `docs/USER_WORKFLOWS.md:123-124,127` mention it. darwin does take the POSIX branch (`:158`), but CI covers only ubuntu-24.04 and Windows (`:70`). Suggest "Linux (other POSIX systems such as macOS are untested)".
- **N-4. Windows error masking.** At `scripts/plugin-package.mjs:159`, `lstatOrNull` can throw for codes other than ENOENT/ENOTDIR. That error would replace the move error and stop the retries. It still ends as `unexpected` with no absolute path.
- **N-5. A second install can get a different reason.** If it checks while another install holds its empty claim (`:162`-`:168`), its first check (`:371`) refuses it as `not-managed` (`:259`), not `install-collision`. That is safe and the window is tiny, but `docs/USER_WORKFLOWS.md:90` implies a second install always gets `install-collision`.
- **N-6. Optional test case.** The usage test (`tests/plugin-install.test.mjs:1355-1365`) does not try a top-level `publishOps: null`. The code does handle it (`:353`).
- **N-7. One test edit was outside the plan.** The N-2 assertion change at `tests/plugin-install.test.mjs:1266` is equivalent and harmless, and is explained in the 021 report, line 7. The other `USER_WORKFLOWS` regexes are correctly escaped (`:882, 1044, 1058, 1068, 1202, 1220`).

**What I checked, by brief item**

1. **Atomicity:**
   - A folder that exists before the claim, or appears during staging, makes `mkdirSync` fail with EEXIST, which becomes `install-collision`. This also covers files and dangling links, since `mkdir` does not follow links.
   - While the claim is held, nothing else can be created at that path except by deleting the claim. Content written into the claim is caught at `:167` or `:171`.
   - The installer never writes to, moves or changes the mode of the folder it found; it only lists it and reads its status.
   - The only remaining race is the one documented, except for the timing (N-1).
2. **Failure paths:** the claim is removed only when its device and inode match and it is empty (`:166,170`). The error types are correct. A claim `mkdir` failing for other reasons is rethrown and ends as `unexpected` (`:448`). None of this is tested (I-1).
3. **Windows:** with no destination, the retry codes, attempt limit and backoff are unchanged (`:136-143`). Build still calls it with the defaults (`:237`). An existing destination is refused at once. R1-c passed on Windows (`015:63`), and its run before the fix had failed with a raw `EPERM` after 5.7 s (`015:61`).
4. **Preserved behavior:** apart from the new seam check (`:353-357`) and the final step (`:403-405`), `installPlugin` is unchanged (`:347-406`). `plugin-install` plus `plugin` passed on both hosts (86 tests), and so did the package test and `validate` (`015:63-67`).
5. **Tests:**
   - R1-a and R1-b are deterministic. The racing folder is created synchronously inside the hook or seam, with no timers.
   - Both fail on 85bea28 (`015:60`).
   - The narrowing mutant (a second existence check plus a plain rename) passes R1-a but fails R1-b (`015:62`). So R1-b does exercise the publication step, as the request requires.
   - The shared assertions (`:1298-1315`) cover device and inode, emptiness, mode 0700, that `skills` holds only `kordrun`, that exactly one staging folder is kept and named, and that the message has the expected text and no absolute path.
   - The seam is used only at `:159,162,168`. Cleanup and staging use `node:fs` directly (`:166,170,395-398`). Usage validation runs before anything is written.
6. **Messages and docs:** the message uses relative names only. The recovery link (`:23`) points to "Upgrade and recovery", which contains "Concurrent installs" (`docs/USER_WORKFLOWS.md:122`). The docs match the code apart from N-1 to N-3 and N-5.
7. **Scope:** git status shows only the three owned files changed outside the task audit, and none of them are in the plugin artifact. The rebuilt identity is recorded on both hosts (`015:74-77`): 0.2.0-dev.0.d2f83c14b7b2, source_hash d2f83c14…, 42 files, install_record_sha256 333c1e68…. I did not recompute these.

**Still needed for delivery:** AGENTS.md requires the hosted Linux and Windows tooling checks on the new source head. The full `npm test` was not run locally on the F001 content; only the focused tests, the package test and `validate` were. Per the plan, hosted CI covers the full suite.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\evidence\015-r1-red-green.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\follow-ups\F001\review-diff-r1.patch`

D023 verdict: acceptable for delivery, with no blockers. I-1 (tests for the cleanup and post-claim checks) should be added in this round or recorded as deferred, and delivery still needs the hosted Linux and Windows checks on the new head.
