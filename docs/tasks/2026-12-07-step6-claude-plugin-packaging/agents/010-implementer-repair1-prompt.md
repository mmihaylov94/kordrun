# Implementer resume: repair round 1

Review: agents/008-reviewer-result.md. Dispositions: decisions.md, section "Review dispositions, repair round 1".
Implement in scripts/plugin-package.mjs only: M-1 (links allowed above the owned target; refuse a link or non-directory
only at skills/kordrun and at the build output's own Kordrun folders as stated; non-directory ancestors refused with a
relative folder name), m1 (NUL refused), m2 (\uFEFF escapes), m3 (versions echoed and folder named in every
existing-target and link refusal, with the "Upgrade and recovery" pointer), m4 (safeName), m5 (denylist additions),
m9a (bounded win32 rename retry). If the staged re-verify path (m6) needs a small exported seam to be testable, add one
only if it does not weaken production behavior, and say exactly what it is. No other files: the test-writer owns the
tests and tests/ci-inventory.test.mjs in parallel.

Run a short CLI smoke of the changed behaviors (temp dirs under os.tmpdir(), CLAUDE_CONFIG_DIR unset; use a junction
for a linked Claude directory and linked skills folder on Windows). Do not run the test suites. Report changes, any
seam, smoke output and limitations.
