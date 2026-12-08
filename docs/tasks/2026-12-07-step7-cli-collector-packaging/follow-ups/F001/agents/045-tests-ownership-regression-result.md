<!-- Coordinator note: # D045 result: W-tests, ownership regression (F001), as returned. -->

D045 result: W-tests ownership regression

The new file reproduces the reported defect against the current, unfixed code. Cases 1, 2 and 4 fail as expected, and the other four pass. I changed no product code.

**Files I changed**
- `c:\Users\mmiha\Programming\kordrun\tests\kordrun-collector-ownership.test.mjs` (new)
- `c:\Users\mmiha\Programming\kordrun\package.json`: only the `test` script line. The new file sits right after `tests/kordrun-plugin-only.test.mjs`, and the JSON still parses.

All tests drive the packaged CLI from the base tarball, using a temporary world, the fake scheduler with `DayflowTest-*` task names, and a free port.

**Command and result:** `node --test --test-concurrency=1 tests/kordrun-collector-ownership.test.mjs`, exit 1, 4 passed and 3 failed. A later whole-file run reproduced the same 4 passed and 3 failed (the exit code was 1 in all runs); no leftover `kordrun-s7-world-*` folders remained.

| # | Test | Result | What it shows |
|---|---|---|---|
| 1 | `check` refuses a foreign non-empty directory | FAIL | `check` returned exit 0, outcome `checked`, no refusals, where `collector-dir-not-empty` with exit 1 was expected. |
| 2 | First `init` refuses it before any change | FAIL | `init` returned exit 0, outcome `installed`, so it installed into the directory holding `notes.txt` and `foreign-folder/`. |
| 3 | An empty pre-existing directory is accepted | pass | `check` and `init` both succeed, so the refusal is not over-broad. |
| 4 | `remove` keeps unrelated entries added after a managed install | FAIL | `remove` ran. A project had been registered first. Afterwards `assert.equal(existsSync(installDir), true)` failed with actual false, so the whole directory including `after.txt` and `keep/` was deleted. |
| 5 | `remove` deletes the directory when only owned entries exist | pass | No install directory is left, and no `collector-dir-kept` warning appears. |
| 6 | Crash after `app-renamed` during first `init`, then `kordrun recover` | pass | The child really died at the checkpoint and left a pending record. `recover` exits 0 and is not refused. The collector comes up and `install.json` exists. |
| 7 | Rerunning `init` after that crash | pass | `init` recovers the pending init first (exit 1, outcome `recovered-finished`, no refusals, next `kordrun init`). A second `init` exits 0 with the collector healthy. |

Case 4's final assertion, that `remove` emits a `collector-dir-kept` warning, is placed last. The current output shows only `data-kept`, so that assertion has not been reached. The earlier assertions already show the directory deleted, which is the defect.

I wrote case 7 first as "rerun `init` exits 0". The first run showed the product recovers a pending init first, so I fixed my expectation to match that existing behaviour.

**Cases I could not drive:** none. The crash hook (`runCliChild` with `crashAt: 'app-renamed'`) is reachable through the packaged CLI, so case 6 is a real crash and not a fake.

I made no commits.
