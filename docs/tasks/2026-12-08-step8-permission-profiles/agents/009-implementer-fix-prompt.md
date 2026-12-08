# D009 brief (resume W-impl): three bounded fixes before the stable verification wave

Same ownership as D006. Test results: agents/008-test-writer-run-result.md (197 pass, 1 fail, 3 platform skips).
Coordinator decisions on your deviations 1-8: all accepted (HKCU union; `preview --remove` without installation;
status refusing malformed settings; registry `unreadable` refusal; extra seams; drifted entries dropped from the record;
record restore after `settings-changed`; both `allowManagedPermissionRulesOnly` locations).

Fix:

1. `details.permissions.profile` and `.managed` are `null` for `preview --remove` and `remove`. Plan 2.2 gives both as
   objects for every action: fill `profile` from the shipped profile (`{version, sha256}`) and `managed` from
   `readManagedPolicy` (removal must not be refused by managed policy; only report it). Failing test:
   `criterion 13: preview --remove and remove carry the same details.permissions shape` in
   tests/kordrun-permissions.test.mjs.
2. An invalid (or mismatched) record for the *current* target must not also appear in `other_records` nor trigger
   `permissions-records-elsewhere`; `other_records` lists records whose stored target differs from the current one.
3. Text output: on a machine where every profile rule is already present, preview/status print 153 `=` lines. Collapse
   unchanged/present rules into one count line in text mode (for example `= 153 rules already present (--json lists
   them)`), keep `+`, `-`, `!` lines in full. `--json` is unchanged.

Run `npm run validate` and `node --test tests/kordrun-permissions.test.mjs tests/permissions-settings.test.mjs
tests/permission-profile.test.mjs tests/kordrun-cli.test.mjs` (the test files are the test writer's; do not edit them).
Report changes and results.
