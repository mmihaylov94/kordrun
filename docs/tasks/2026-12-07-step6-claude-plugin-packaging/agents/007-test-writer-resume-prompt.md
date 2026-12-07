# Test-writer resume: run scoped tests on the joined implementation

The implementer has finished (agents/004-implementer-result.md). Interface settlements S-01 to S-04 are in decisions.md:
assert the single implemented reason for each case (tighten the reason sets you listed) and keep the recovery pointer
check. You are the sole check runner for this scoped run; no other writer is active.

Run, with CLAUDE_CONFIG_DIR unset:
  node --test tests/plugin-install.test.mjs tests/plugin.test.mjs
  npm run test:package
Fix failures that are test defects in your owned files. If a failure is an implementation defect, do not edit
scripts/plugin-package.mjs: report it with the failing assertion and evidence. Do not weaken assertions to pass.
Report the exact commands, pass/fail/skip counts, skipped tests with reasons, edits made, and any implementation
defects found.
