<!-- Coordinator note: the test-writer's final report for repair round 2, as returned. -->

I added the repair round 2 tests to `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`, edited nothing else, and did not run them. I only ran `node --check`, which passed.

**N-1 tests (three new)**
- **Claude directory:** a link to a missing folder is refused as `not-managed` through both the API and the CLI. The message names the "Claude configuration directory" and points to `USER_WORKFLOWS.md`. It does not contain `unexpected` or `ENOENT`, and has no absolute path. The link stays a link, the missing destination is not created, and the tree is otherwise unchanged.
- **`skills`:** the same refusal for a link to a missing folder, with the message naming `skills`. The Claude directory is byte-identical afterwards, including its `settings.json`, and no staging folder is left.
- **Build output:** an output folder that is a link to a missing folder is refused as `artifact-invalid`, with no `unexpected`/`ENOENT` text and no absolute path. The link stays in place and the missing destination is not created.

**m5 hint test (one new)**
- Seven denylisted build sources are each tried alone: `credentials.json`, `settings.local.json`, `token.json`, `telemetry.json`, `config.local.json`, `client-secret.md` and `my-credentials.md`.
- Each is refused as `unlisted-source`, the message names the file, there is no absolute path, and the message must not match `/extend the allowlist/i`. Nothing is written.
- The test does not assert the positive "refused by design" wording, because its text is not specified.

**N-2:** no test written. `scripts/plugin-package.mjs` exposes no deterministic seam for two devices (only `beforeCopy`), and a second volume cannot be assumed in a temp folder. A comment at the end of the file records this.

When you resume me to run these, the three N-1 tests will fail until the implementer's fix is in. As described in the re-review, the script currently ends with `unexpected: ENOENT mkdir` for a link to a missing folder.
