# Test-writer resume: N-2 test and repair round 2 run

The implementer joined (agents/015-implementer-repair2-result.md); settlement S-06 accepts the test-only seam
`installPlugin(..., { deviceOf(path, role) })`. Add the N-2 test through it (skills on another device -> not-managed,
no staging folder, nothing installed, no absolute path; deviceOf null -> usage; an existing identical install on such a
setup still returns unchanged) and replace the end-of-file N-2 comment. Optionally assert the positive "refused by
design" hint now that its text exists. You are the sole runner. With CLAUDE_CONFIG_DIR unset run:
  node --test tests/plugin-install.test.mjs tests/plugin.test.mjs tests/ci-inventory.test.mjs
  npm run test:package
Report commands, counts, skips with reasons, edits and any implementation defect (do not edit the script).
