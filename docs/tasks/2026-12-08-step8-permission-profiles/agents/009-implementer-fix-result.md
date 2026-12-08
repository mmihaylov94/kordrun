# D009 result: implementer fixes (kordrun:implementer, resumed, verbatim report)

All three fixes are in, and the requested checks pass: `npm run validate` passes, and the four test files give 160 tests, 157 passed, 0 failed, 3 skipped. One choice in fix 3 differs from the brief's wording, because an existing test still expects the old per-rule line.

**What changed:**
1. **Profile and managed on remove paths** (`tools/cli/permissions.mjs`):
   - `preview --remove` and `remove` now fill `details.permissions.profile` with `{version, sha256}` and `details.permissions.managed` from `readManagedPolicy`.
   - Managed policy still refuses only `apply`. On removal it is just reported, and the remove plan hash leaves it out.
   - If the profile can't be loaded during a removal, the command gives a `profile-invalid` warning instead of refusing, since removal doesn't need the profile.
2. **`other_records`** (`tools/cli/permissions.mjs`): the current target's own record file is always left out, whether it is valid, invalid or mismatched. Its state is reported in `details.permissions.record`. So `other_records` and the `permissions-records-elsewhere` warning cover only records whose stored target differs.
3. **Text output** (`tools/cli/main.mjs`): with more than 10 present rules, the `=` lines collapse into one count line, for example `= 153 rules already present (0 owned, 153 not owned; --json lists them)`. The `+`, `-` and `!` lines are still printed in full, and `--json` is unchanged.

**Decision for you:** a strict collapse broke the test writer's `criterion 3/13: the text output lists + and = lines...` test, which expects the line `= allow Bash (already present, not owned)`. I'm not allowed to edit that test, so I added the threshold: up to 10 present rules are listed one per line, and more are collapsed. That keeps the test passing and still turns the all-present case into one line. If you want a strict collapse instead, set `PRESENT_LISTED` in `tools/cli/main.mjs` to 0, and the test writer then needs to change that one assertion.

**Results:**
- The 3 skips are platform skips in the test writer's files:
  - the POSIX case-sensitive file-name check for B1;
  - POSIX file mode bits;
  - a file symlink target, which can't be created here (EPERM).
- My scratch CLI smoke run (`C:\Users\mmiha\AppData\Local\Temp\claude\s\526225895123\scratchpad\cli.mjs`) still passes all 6 checks.
- An all-present preview (`...\scratchpad\collapse.mjs`) printed the single `= 153 rules already present ...` line shown above.

I ran only the files you named, not the full `npm test`.

Coordinator disposition: the 10-rule threshold is accepted.
