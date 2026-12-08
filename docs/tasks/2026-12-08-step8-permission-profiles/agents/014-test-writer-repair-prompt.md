# D014: W-tests repair round 1 (review D012 test findings and coverage for the fixes)

Read agents/012-reviewer-result.md in the task directory. W-impl is fixing findings 1-7 in parallel with exactly this
behavior (names are settled): see agents/013-implementer-repair-prompt.md items 1-7. Edit only your owned test files
(tests/permission-profile.test.mjs, tests/permissions-settings.test.mjs, tests/kordrun-permissions.test.mjs,
tests/kordrun-fixtures.mjs, tests/package.test.mjs). Never weaken an existing assertion.

Add or change:
- Crash loop at permissions-settings.test.mjs:628: include `beforePending`.
- One command-level Windows test (platform 'win32') with a stubbed exec returning `kordrun-registry:1` output (absent
  for both hives, and one case with a base64 value setting allowManagedPermissionRulesOnly true -> apply refuses
  `managed-rules-only`).
- Make the loose assertions at kordrun-permissions.test.mjs:165 and :477 assert the exact states.
- Tests for each fix: 1 number-not-preserved refusal only when reformat is needed (and a canonical file with 1e3-free
  numbers still applies); 2 managed file with a duplicate key is readable (last wins) while invalid JSON is
  `managed-unreadable`; 3 the permissions directory is gone after the last remove and `kordrun remove` then deletes the
  home; 4 an injected non-Kordrun error before rename restores the previous record and the command reports
  `permissions-write-failed` with no path in the message; 5 `permissions-record-misplaced` warning; 6a explicit
  --settings with a relative CLAUDE_CONFIG_DIR is accepted, 6b `preview --remove` works with an invalid release
  manifest, 6d invalid record gets `kordrun permissions status` next line; 7 an old matching .tmp is removed and a
  fresh one and a non-matching name are kept (set mtime with utimesSync).
Use isolated temporary directories only; no real settings, Claude, network or registry.

You are not the sole runner this round: you may run only the three permissions test files, and failures from code not
yet fixed by W-impl are expected until it reports. Report tests added, what you ran and results.
