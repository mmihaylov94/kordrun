# D016 — test writer T1 (resume of W-tests) — repair round 1 run

I1 and I2 have joined (agents/013-implementer-i1-fix-result.md, agents/014-implementer-i2-fix-result.md).
Read I1's exact new messages and limitations, in particular the lazy top-level dynamic import of
project-context.mjs in plugin-runtime.mjs: a static import-closure check in RT-20 must also follow
dynamic `import('./…')` specifiers, or it must assert the file is present by another sound means.
Do not just drop the check.

You are the sole runner. Run from the repository root:
  node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs
  node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs
  npm run test:package
Fix test-side issues in your owned files only, and never weaken a requirement. List any
implementation defects without changing code. Re-run until stable. Report the commands, the
pass/fail/skip counts, your changes and any defects.
