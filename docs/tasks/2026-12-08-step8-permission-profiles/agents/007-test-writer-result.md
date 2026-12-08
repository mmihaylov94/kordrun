# D007 result: test writer (kordrun:test-writer, verbatim report)

All three test files and the profile assertion are written. I haven't run any of them. I only ran `node --check` on each file to confirm the syntax parses.

## Files
- `c:\Users\mmiha\Programming\kordrun\tests\permission-profile.test.mjs` covers criteria 1 and 2.
  - It embeds a frozen copy of the 21 allow, 93 deny and 39 ask rules, generated from evidence/001 so there are no typos.
  - It checks the allowed keys, path-scoped rules, Bash/PowerShell pairs with identical specifier text, rule syntax, group reasons, `loadProfile` rejections, `package.json` `files`, `npm pack`, and the release tarball.
- `c:\Users\mmiha\Programming\kordrun\tests\permissions-settings.test.mjs` covers the engine, criteria 3 to 10, plus B1, M2, M3, M6, m2, m4, m5 and m7.
  - Setup cases: record key through a junction or symlink, `planHash`, `previewPermissions`.
  - Apply/remove cases:
    - apply and remove semantics, with BOM, CRLF and mode
    - 13 malformed-input cases
    - record-invalid and record-mismatch
    - M2 unchanged whatever the hash
  - Crash and recovery cases: the `afterPending`, `beforeRename` and `beforeFinalize` seams, both M3 reconciliation orders, and profile update with a synthetic older profile.
  - Managed policy: stubbed registry shapes (absent, valid, multi-line, invalid, rules-only), drop-ins, union, and rules-only refusal.
  - Coexistence with telemetry setup and revert in both orders, engine level.
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-permissions.test.mjs` covers the CLI through `main()`, with isolated worlds from the existing fixtures.
  - Wiring: usage errors, exit codes, `--help`, exit 3 without an installation, and status/remove with only a home.
  - Preview and apply: preview read-only and redaction, text and `--json` shape, apply and M2 repeatability, `plan-stale`.
  - Remove and uninstall: remove, drifted rules, `kordrun remove` warning and next lines, and `other_records`.
  - Target resolution: the default target, M5 mismatch in both directions, `--settings` warning, and the guard.
  - Refusals, conflicts and locking: malformed settings, record problems, managed policy, conflicts, and the home lock.
  - `init` and coexistence: `init` leaves settings untouched, and one test runs telemetry with the collector in both orders.
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs` gets one added line asserting the profile, both engine files and the three new tests are packed.
- I did not change `tests/kordrun-fixtures.mjs`; the existing helpers were enough.

## Findings against the implementation, from reading `permissions-settings.mjs`, `permissions.mjs`, `main.mjs` and `lifecycle.mjs`
1. **Profile/managed null on remove paths.** The plan (section 2.2) gives `details.permissions` a `profile` and a `managed` object for every action. For `remove` and `preview --remove` the handler returns `profile: null` and `managed: null`. The test "preview --remove and remove carry the same details.permissions shape" asserts the plan and will fail until one side changes.
2. **Drifted entries are forgotten.** `planRemove` drops edited or moved entries from the record, so the record is deleted. Only duplicated owned rules are kept. Plan 2.3 says only that the rules are kept and reported, so my tests assert that and a no-op second remove, not record retention. The telemetry module keeps drifted keys in its record. The coordinator should decide which behaviour is intended.
3. **HKCU precedence contradiction in the plan.** Criterion 10 says HKCU is ignored when an admin source exists. Disposition M8 says conservative union, HKCU included. The implementation follows M8 and adds a note. I tested HKCU alone and union wins, and did not assert "ignored".
4. **`profile_outdated`.** It is `null` when no record exists. I assert only "not true" in that case.
5. **Invalid record in `other_records`.** An invalid record for the current target also appears in `other_records` and triggers `permissions-records-elsewhere`. I don't assert that either way.
6. **Engine apply API.** The engine's `applyPermissions` needs `expectedHash` unless the result is unchanged. The brief's interface list does not name `previewPermissions`, but my engine tests use it to get the preview hash.

## Assumptions and untested items
- **Drop-in order.** The test asserts notes appear in drop-in file order (10-first before 20-second). That is my reading of "drop-in order holds".
- **M5 mismatch on status and remove.** The tests assert that `status` and `remove` also refuse `config-home-mismatch`. The plan states the rule without naming actions, and the implementation does refuse for those actions.
- **Skips.** The junction/symlink and file-symlink cases skip themselves with a reason if the OS refuses to create the link. Mode-bit cases skip on Windows.
- **Untested.**
  - Live Windows registry, real Claude behaviour and the VS Code part of F-03 (fixture-only by design).
  - Exact refusal reasons for the link, over-1-MiB and folder-as-settings cases. The plan does not name them, so I assert only a coded refusal with nothing written.
  - The `CLAUDE_CONFIG_DIR` consumption part of criterion 17 (live only).
  - Criterion 14 (no change to `claude-settings.mjs`, the other collector app files or `command-render.mjs`) is left to diff review. I did not add an assertion to an existing collector-version test.

I ran nothing else. When you tell me to run, I'll execute the three new files plus `tests/kordrun-cli.test.mjs` and `tests/package.test.mjs` with `node --test`, and fix any wrong guesses about return shapes on my side.
