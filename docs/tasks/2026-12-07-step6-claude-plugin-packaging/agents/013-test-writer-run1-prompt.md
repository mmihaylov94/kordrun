# Test-writer resume: align and run repair round 1 tests

The implementer joined (agents/010-implementer-repair1-result.md). Settlement S-05 in decisions.md: a non-directory
ancestor is refused as `not-managed` (install) and a non-directory build output as `artifact-invalid`; the
`installPlugin` option `beforeCopy({artifact})` is a test-only seam. Align your assertions (do not weaken them), add the
staged re-verify tests through `beforeCopy` (an edited file -> content-changed naming the leftover staging folder,
target absent afterwards; a swapped artifact -> identity-mismatch), and update any wording assertions to the new
message tails. You are the sole runner. With CLAUDE_CONFIG_DIR unset, run:
  node --test tests/plugin-install.test.mjs tests/plugin.test.mjs tests/ci-inventory.test.mjs
  npm run test:package
Report commands, counts, skips with reasons, edits, and any implementation defect (do not edit the script).
