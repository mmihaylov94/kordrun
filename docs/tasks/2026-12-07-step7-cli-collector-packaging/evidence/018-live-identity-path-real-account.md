# Evidence 018: live identity, PATH and real-account refusal checks for the accepted S4 release

All three checks used the accepted S4 T1 release `kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz`
(release_hash `1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7`), installed into a temporary npm prefix
with a temporary npm cache and configuration. The scripts are the coordinator's scratch files `wsl-pack-s4.sh`,
`live-readonly-s4.mjs` and `live-readonly-s4b.mjs`, not committed.

## Roadmap row 3: the same release from Windows and WSL2

`npm run release:pack` in a fresh WSL2 clone of a20d5ff (Node 22.23.5) produced `kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz`
with the same release_hash and the same tarball sha256 (`58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808`)
as the Windows acceptance build (evidence/013). The Windows build also built a CRLF-forced clone, which gave the same
release_hash.

## Roadmap row 13: `kordrun` on PATH (Windows)

With only the temporary prefix put first on PATH, `where kordrun` resolved to the prefix. `kordrun version --json` exited
0 with version `0.3.0-dev.0.r1a01452ef3fa`, `released: true` and the expected release_hash.

## Roadmap row 15: real-account refusal (read-only, Windows, no test guard, real defaults)

The owner's account has a schema 1 personal plugin in `~/.claude/skills/kordrun` and the live legacy
`DayflowTokenCollector` task.

1. `kordrun check <T1 tarball>` with the real Claude directory: exit 1, refused with `plugin:different-version`. The check
   stops at the plugin refusal.
2. `kordrun check <T1 tarball> --config-home <empty temporary folder>`, to reach the collector checks against the real
   machine: exit 1, refused with `collector:collector-unmanaged`, `collector:collector-legacy-task` and
   `collector:collector-port-busy`.

For both runs:
- The isolation snapshot was identical before and after: the live task XML hash, the live collector folder, the live
  store's `layout.json` and projects, `~/.claude/skills/kordrun` and `~/.claude/settings.json`.
- `%LOCALAPPDATA%\Kordrun` did not exist before or after.

Results (redacted: the prefix is shown as a label):

Run 1:
```json
{
 "path_first": "<temporary prefix>",
 "version_on_path": {
  "exit": 0,
  "version": "0.3.0-dev.0.r1a01452ef3fa",
  "released": true,
  "release_hash_matches": true
 },
 "real_account_check": {
  "exit": 1,
  "outcome": "refused",
  "refusals": [
   "plugin:different-version"
  ],
  "warnings": []
 },
 "isolation_unchanged": true,
 "kordrun_home": {
  "before": false,
  "after": false
 }
}
```

Run 2:
```json
{
 "path_first": "<temporary prefix>",
 "version_on_path": {
  "exit": 0,
  "version": "0.3.0-dev.0.r1a01452ef3fa",
  "released": true,
  "release_hash_matches": true
 },
 "real_account_check": {
  "exit": 1,
  "outcome": "refused",
  "refusals": [
   "collector:collector-unmanaged",
   "collector:collector-legacy-task",
   "collector:collector-port-busy"
  ],
  "warnings": []
 },
 "isolation_unchanged": true,
 "kordrun_home": {
  "before": false,
  "after": false
 }
}
```
