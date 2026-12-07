<!-- Coordinator note: the test-writer's final report for repair round 1, as returned; harness "&lt;" escapes restored. -->

I wrote the repair-round tests as instructed and ran nothing, not even `node --check`, beyond a syntax check of the two files I edited (both passed).

Files edited:
- `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs`: comment only. It now says the fixture is copied from `workflow-tools.yml` as of d7cb89e and that the workflow has since gained a plugin artifact step.

I did not touch `plugin.test.mjs` or `package.test.mjs`. I added new tests and extended existing cases; I did not weaken any assertion.

## Disposition to test map
- **M-1, linked Claude directory:** installs into the link's destination, the link stays in place, a repeat via the CLI `--config-home` gives `unchanged`, and nothing else changes. A second test covers a linked default `~/.claude` in a child with HOME redirected.
- **M-1, linked `skills` folder:** installs into its destination, its other content is untouched, and a repeat gives `unchanged`.
- **M-1, linked target:** the existing live and dangling cases remain. A new test links `skills/kordrun` to a valid managed install elsewhere; it is refused as `link-target` and both trees stay unchanged.
- **M-1, non-directory ancestor:** three cases, each checking no absolute path, nothing written and the file left unchanged.
  - `skills` is a file: the message names `skills` and points to `USER_WORKFLOWS.md`.
  - The Claude directory is a file: the message says "Claude configuration directory" and points to `USER_WORKFLOWS.md`.
  - A file sits above the Claude directory: refused.
- **M-1, build:** an output folder below a linked folder builds and verifies. A non-directory output folder is refused with a typed reason and no absolute path.
- **m1:**
  - Build refuses NUL in a plugin doc and in a runtime module, both as `artifact-invalid`.
  - `verify` refuses a stored NUL with patched hashes as `identity-mismatch`.
- **m3:** edited, extra and missing refusals, and the forged-identity refusal in AC-08, must echo `installed <v> … candidate <v>`, in both the API message and the CLI line.
- **m4:** six hostile names listed in the metadata are replaced by `<invalid>` and never echoed. They are `/etc/passwd.md`, `C:/Windows/…`, `C:\Windows\…`, `../escape.md`, `docs/../../escape.md` and `docs/..`. A safe relative name is still echoed.
- **m5:**
  - Build refuses `token.json`, `auth-token.md`, `Access-Token.md`, `config.local.json`, `my.local.json`, `telemetry.json` and `Telemetry-notes.md`.
  - Three of these are also tested as listed off-allowlist files in `verify`.
- **m6:** a Linux-only test with an unreadable file expects `kordrun-plugin: unexpected: EACCES open; …`, with no path. It skips on win32, for root, and where the file system ignores permission bits.
- **m7:** the non-UTF-8 build case now asserts `artifact-invalid` and no absolute path.
- **m8:** done, comment only.
- **Not tested:**
  - The staged re-verify path: `scripts/plugin-package.mjs` exposes no seam to reach it deterministically. A comment in the test file records this.
  - Atomicity: rejected per the dispositions.

## Assumptions to confirm when the tests run
- Every non-directory ancestor refusal (`skills` as a file, the Claude directory as a file, a file above it) is asserted as `link-target`, the reason `ensureDirectory` uses today. The dispositions do not name a reason. If the implementer picks another, I will change these assertions.
- I assume the new versions text reads `installed <v>…candidate <v>`. That is a loose pattern, not the exact `different-version` wording.
- In the m4 test, `missing-files` must still be the reason for a listed name that is absent, and the hostile name must reach the message through `safeName`.
