# D011 implementer B resume (W-impl-config-docs): apply the test-writer default per decision 003

Read decisions/003-test-writer-default-blocker.md, then apply items 1–4 and 6:

- Set effort medium in tools/workflow/config-defaults.v1.json and plugin/agents/test-writer.md, and
  name the level in the three doc places you listed. Mention Dayflow's high override as the example of a
  project override.
- tools/workflow/validate.mjs: the CLI entry point validates templates/dayflow definitions against the
  Dayflow example's effective profiles (load through the existing loader/validator path; no new
  network or git use). Leave validatorProfiles(root) semantics unchanged and documented.
- tests/dayflow-equality.test.mjs DE-02: rewrite as the explicit equalities plus the single asserted
  deviation (item 4). Do not weaken the other assertions.
- Update your own tests that the default change breaks (config-loader O-03, V-01, V-02, config-v2
  AC1 golden hashes, validator-profiles VP-*). Change each to the new correct expectation and list
  every edit.
- README.md and AGENTS.md: align the live-pilot sentence with CLAUDE.md (item 6).

New owned files for this dispatch: tools/workflow/validate.mjs, tests/dayflow-equality.test.mjs,
docs/workflow-config/examples/dayflow.example.json (only if a change is needed). Do not edit
tests/historical-resume.test.mjs, tests/dispatch-profile.test.mjs or other A-owned files; list the
failures you see there for A2.

Checks: `node --test tests/config-loader.test.mjs tests/config-contract.test.mjs tests/config-v2.test.mjs tests/validator-profiles.test.mjs tests/legacy-capture.test.mjs tests/plugin.test.mjs tests/config-specialists.test.mjs tests/dayflow-equality.test.mjs`
and `npm run validate`. Report the files, every test edit, actual results and the remaining failures
for A2. Report before the turn limit.
