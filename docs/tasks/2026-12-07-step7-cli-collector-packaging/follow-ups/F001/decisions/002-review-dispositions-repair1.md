# F001 decision 002: dispositions of the D047 review (repair round 1 of 2 for the F001 findings)

| Finding | Disposition |
| --- | --- |
| Minor 1: a linked install directory loses its link on remove, and the warning says it was left in place | **Fix** (D049): lstat the install directory; for a link, remove owned entries in the target but never the link; report it kept. |
| Minor 2: weaker retries than `rmSync` (read-only files, ENOTEMPTY of a just-emptied folder, ignored `app*` result) | **Fix** (D049): clear the read-only attribute on EPERM before retrying an owned file; retry ENOTEMPTY while the folder reads as empty; an `app*` folder that cannot be removed is reported in `kept_entries`. |
| Minor 3: acceptance 3 and 5 untested; no remove test with a foreign file inside `app/`, look-alike names, a junction named like an owned entry, or a linked install directory | **Fix** (D050): tests against the collector module and the `collector.mjs` CLI in tests/kordrun-collector-ownership.test.mjs. |
| Nit: a regular file named `app` gets `collector-unmanaged` | **Fix** (D049): treat `app` as a collector only when it is a real directory; otherwise the non-empty refusal applies. |
| Nit: an lstat error other than missing is not reported as kept | **Fix** (D049): report it in `kept_entries`. |
| Nits: hidden `desktop.ini`, a deliberate same-user race between lstat and readdir, ownership list per release | **Accepted** as is. The refusal is correct, the race needs a deliberate local action, and a per-release difference keeps files rather than deleting extra ones. |
