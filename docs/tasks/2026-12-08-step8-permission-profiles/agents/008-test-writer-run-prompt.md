# D008 brief (resume W-tests): run your tests against the landed implementation

The implementation has landed (D006, report agents/006-implementer-result.md: exported interfaces, reason codes and
deviations 1-8). Coordinator decisions on the open points from both reports:

- HKCU: conservative union (M8) is intended; criterion 10's "ignored" wording is superseded. Keep your union test.
- Drifted owned rules are reported once and dropped from the record (implementer deviation 6 / your finding 2): accepted.
- `preview --remove` without an installation: accepted. Status refusing a malformed settings file: accepted.
- Your finding 1 (remove/preview --remove `profile` and `managed` null) and finding 5 (an invalid record for the
  current target listed in `other_records`) are implementation defects to be fixed by the implementer; keep your
  assertions as the plan states them.
- Win32 CLI tests must stub the registry output (`kordrun-registry:1` format, implementer deviation 4).

Now run only `node --test tests/permission-profile.test.mjs tests/permissions-settings.test.mjs
tests/kordrun-permissions.test.mjs tests/kordrun-cli.test.mjs tests/package.test.mjs` (note: package.test.mjs has a
precondition that wants `npm test`; run `npm run test:package` for it instead). Fix wrong guesses about return shapes
on your side only where the implementation matches the plan/dispositions; otherwise leave the failing assertion and
report it as a defect with the output. Report counts, each remaining failure with its output and your classification
(test bug fixed / implementation defect), and the final state of your files.
