# D034: W-tests (resume), move the T4 acceptance check after the store exists

The second Windows acceptance run with your D033 fixes passed 30 checks; only `check-t4` failed. Without an audit store,
`check` of T4 exits 0 (no `layout.json`, so no layout to refuse; tools/cli/compat.mjs:62, lifecycle.mjs `storeInfo`).
That is the intended product behaviour; see the addendum in decisions/009-acceptance-harness-fixes.md.

Change only `scripts/acceptance/step7-tarball.mjs`: run the T4 check after the audit store exists, in both modes (after
`project-register` in windows-service mode, after `project` in portable mode). First assert `<dirs.data>/layout.json`
exists, then `check <T4> --home <dirs.home> --data-dir <dirs.data>` (the installed home supplies the collector location;
add `--no-collector` in portable mode) must refuse with `incompatible-audit-layout`, and `kordrun version` must be
unchanged. Keep the check id `check-t4` and AC-05.

Do not run the acceptance script; `node --check` is fine. No commits. Keep your turns few.
