# Verification round 1 (after repair round 1 and applied docs)

- Runner: coordinator (sole check runner for this snapshot).
- Command: `npm run check`, cwd repository root; Windows 11, Git Bash, Node v26.13.1.
- Content before: fingerprint 18fe4c3d4f2a5b0141ecca6bd5fef8523650714fe9873bf04bec7d6773fe82b3
  ([006-content.json](006-content.json)); after: `fingerprint --compare` unchanged.
- Result: exit 0; tests 1059, pass 1040, fail 0, skipped 19 (existing platform skips); about 647 s.
  Log: [007-full-check.log](007-full-check.log).
- Coverage: fixture tests only; includes the round-1 tests for D-16, D-17, D-19 and D-21.
- Limitations: Linux not run locally; hosted Linux and Windows checks belong to the pull request.
