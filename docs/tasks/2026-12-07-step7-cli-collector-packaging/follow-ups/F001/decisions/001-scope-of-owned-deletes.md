# F001 decision 001: scope of owned-only deletion

D046 reported (item 6) that the managed upgrade and recovery paths still delete the Kordrun staging folders
`app.new`, `app.old` and `app.failed` recursively (lifecycle recover, `restoreFromMarker`, the upgrade switch and the
first-install rollback). A foreign file placed inside one of those folders would be removed by them.

**Decision: keep those deletes recursive in this round.**

- The request covers `check`, first `init` and `remove`. The upgrade and recovery paths operate on folders that
  Kordrun itself created during a switch, inside a directory that is now verified as Kordrun-owned. Since F001, first
  install also refuses foreign entries inside `app*` folders.
- An owned-only delete there would leave a non-empty `app.old`, and the next rename onto it would fail. That would break the
  restore path that step 7 accepted.
- Top-level unrelated entries are never touched by those paths, because they name only owned folders.
- Recorded as a known limit in the F001 outcome. Files placed by hand inside the collector's own `app*` folders are not
  protected during an update or recovery; they are protected during `remove`.

Also accepted from D046:
- the first-install check in `installCollector` is stricter than top-level (it also refuses foreign files inside
  `app*`);
- a linked directory that resolves to an empty folder is accepted by preflight;
- an invalid `install.json` still leads `uninstallCollector` to remove only owned entries.
