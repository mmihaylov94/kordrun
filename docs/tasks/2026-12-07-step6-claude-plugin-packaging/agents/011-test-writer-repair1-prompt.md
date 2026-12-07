# Test-writer resume: repair round 1

Review: agents/008-reviewer-result.md. Dispositions: decisions.md, section "Review dispositions, repair round 1".
Owned: tests/plugin-install.test.mjs, tests/plugin.test.mjs, tests/package.test.mjs, and a comment-only edit in
tests/ci-inventory.test.mjs (m8). The implementer is changing scripts/plugin-package.mjs in parallel to the settled
dispositions. Write tests for: M-1 (a linked Claude directory installs; a linked skills folder installs; a linked
target is still refused; a non-directory ancestor is refused with a relative name and no absolute path), m1 (NUL in a
source file refused at build; NUL in a stored file with patched hashes refused by verify), m3 (versions and folder
names in the messages), m4 (absolute POSIX, drive-prefixed and `..` names from metadata not echoed), m5 (token,
.local.json, telemetry names refused at build), m6 (Linux-only `unexpected` form via an unreadable file, skipped on
win32 and for root; the staged re-verify path only if the implementer exposes a seam), m7 (non-UTF-8 build asserts
artifact-invalid and no absolute path). Skip link cases with a reason where the platform cannot create them.
Do not run tests yet; you will be resumed to run them after the implementer joins. Report files and the
disposition-to-test map.
