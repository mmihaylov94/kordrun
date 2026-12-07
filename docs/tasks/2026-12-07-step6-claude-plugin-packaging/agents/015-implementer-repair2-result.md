<!-- Coordinator note: the implementer's final report for repair round 2, as returned; harness "&lt;"/"&gt;" escapes restored. -->

I fixed N-1, N-2 and the m5 hint in `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs` only. The CLI smoke passed for every case, but N-2 could only be exercised through a new test seam because this machine has no second drive. As instructed, I did not run the test suites. The `source_hash` is unchanged (`d2f83c14b7b2…`) and the file is still pure ASCII.

**Changes**
- **N-1, link to a missing folder:** before creating a missing Claude directory, `skills` folder or build output folder, `ensureFolder` now checks with `lstat` whether the path is a link. If it is (its target is missing), it refuses without creating anything. ENOENT from `mkdirSync` is now also refused, which covers a link to a missing folder higher up the path. Install refuses as `not-managed` with the candidate version and the "Upgrade and recovery" pointer; build refuses as `artifact-invalid`. The message names the folder, never an absolute path.
- **N-2, `skills` on another device:** for a new install only, just before staging, the device of the Claude directory is compared with the device of `skills`. If they differ, the install is refused as `not-managed` and no staging folder is created.
  - An existing identical install on such a setup still returns `unchanged`, because nothing would be renamed.
  - If the Claude directory or `skills` did not exist, they have already been created when this refusal happens. In the real cross-device case `skills` already exists as the link, so nothing is created.
- **m5 hint:** denylisted build sources are now checked first and get `unlisted-source: Plugin sources refused by design: <names>; names that look like settings, environment, credential, secret, token, telemetry or key files never ship, so rename or remove them.` Other unlisted names keep the "extend the allowlist" hint.

**Seam (test-only):** a new `installPlugin` option, alongside the existing `beforeCopy`: `deviceOf(path, role)`.
- `role` is `'config-home'` or `'skills'`.
- It defaults to `statSync(path).dev`; the command line never passes it.
- Leaving it out keeps the default, and any other non-function (for example `null`) is refused as `usage`.
- To simulate the other-device case, a test passes `deviceOf: (path, role) => role === 'skills' ? 2 : 1`.
- `tests/plugin-install.test.mjs` currently ends with a comment saying N-2 has no deterministic seam. With this seam the test-writer can add a test or update that comment.

**Smoke** (system temp folder, `CLAUDE_CONFIG_DIR` unset; links are junctions to removed folders)

| Case | Result | Missing folder created? |
| --- | --- | --- |
| Claude directory is a link to a missing folder | `not-managed: The Claude configuration directory is not a folder (or a link to a missing folder). Candidate 0.2.0-dev.0.d2f83c14b7b2. Nothing changed. See docs/USER_WORKFLOWS.md "Upgrade and recovery".` | no |
| `skills` is a link to a missing folder | `not-managed: skills in the Claude configuration directory is not a folder (or a link to a missing folder). Candidate …`; the Claude directory still holds only `skills` | no |
| Claude directory sits below a link to a missing folder | `not-managed`, same message | no |
| Build output folder is a link to a missing folder | `artifact-invalid: The build output folder is not a folder (or a link to a missing folder). Nothing changed.` | no |
| `deviceOf` reports `skills` on another device | `not-managed: skills in the Claude configuration directory is on a different drive or file system than the Claude configuration directory; … one rename, which cannot cross devices. Candidate …`; `skills` empty, no staging folder | n/a |
| Normal install with real devices | `unchanged:false` | n/a |
| `deviceOf: null` | `usage` | n/a |
| Build with `docs/token.json` | the new "refused by design" message | n/a |
| Build with `skills/.hidden.json` | still the allowlist message | n/a |

I removed the temp folder after unlinking its 4 junctions.

**Limitations**
- The device check uses `stat().dev`. On Windows this is the volume serial number, so a junction to another drive should differ, but I could not confirm that on a real second drive here.
- The new refusals were tested on Windows only. Linux symlinks were not exercised.
