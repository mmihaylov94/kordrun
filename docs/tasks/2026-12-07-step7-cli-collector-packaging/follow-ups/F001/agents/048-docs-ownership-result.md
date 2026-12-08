<!-- Coordinator note: # D048 result: W-docs, ownership docs (F001), as returned. -->

D048 result: W-docs ownership docs

I added the install-directory ownership rules to `docs/USER_WORKFLOWS.md` and `docs/AGENT_AUDIT.md`. I did not run `git diff`, so the wording comes from your brief rather than the product code. I made no CI or acceptance claims and did not touch the roadmap or README.

**`docs/USER_WORKFLOWS.md`**
- **`init` options paragraph**
  - After "(`collector-location-overlap`)." I added: "`check` and a first `init` also refuse a collector install directory that exists, is not managed by this installation and is not empty (`collector-dir-not-empty`, exit 1, nothing changed); one that holds `install.json` or `app` is refused as `collector-unmanaged`. An interrupted setup of this installation stays recoverable."
  - The paragraph then continues "Then fully restart…" as before.
- **Removal paragraph**
  - Replaced "`remove` deletes the managed plugin copy, collector task and install, and release store and keeps the audit data (`data-kept`); then run" with a version that names what `remove` deletes. That is the managed plugin copy, the collector task, the collector's own entries (`app`, `app.new`, `app.old`, `app.failed`, `install.json`, `install.previous.json`, Kordrun's temporary files) and the release store.
  - It keeps the audit data (`data-kept`).
  - It removes the install directory only if it is empty afterward. Unrelated entries are kept, and the directory with them, with the warning `collector-dir-kept`, while the collector is still reported removed.
  - The text then continues "Then run `npm uninstall -g kordrun`".

**`docs/AGENT_AUDIT.md`**
- After the `collector.mjs uninstall` overlap sentence I added an "Ownership of the install directory" paragraph. It covers the following:
  - `check` and a first `init` refuse a non-empty, unmanaged install directory (`collector-dir-not-empty`, exit 1). `collector-unmanaged` still applies when it holds `install.json` or `app`.
  - An interrupted setup of this installation stays recoverable.
  - `kordrun remove` and `collector.mjs uninstall` delete only the Kordrun-owned entries listed above, with `app*` limited to the collector's own files.
  - The directory is removed only if empty afterward, and unrelated entries are reported as `collector-dir-kept`.
  - The known limit from F001 decision 001 is stated: files placed by hand inside the collector's own `app*` folders are not protected during an update or recovery.
